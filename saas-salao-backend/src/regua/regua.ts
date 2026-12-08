import { randomBytes } from 'crypto';
import { PoolClient } from 'pg';
import { queryWithTenant, withTenantTransaction } from '../config/db';
import { enviarTexto } from '../bot/whatsappCloud';

// Régua de relacionamento via WhatsApp:
//  - lembrete N horas antes, com link de confirmação em um clique;
//  - NPS algumas horas depois do atendimento concluído;
//  - alerta de retorno quando o ciclo do serviço (tempo_retorno_dias) vence.
//
// Duas etapas: planejar (grava uma linha 'pendente' por disparo, com chave
// única para nunca repetir) e enviar (pega as pendentes e manda pela Cloud
// API). Sem número de WhatsApp configurado, a linha vira 'sem_canal' e a
// recepção vê a mensagem pronta para mandar por wa.me.

const FUSO = process.env.TZ || 'America/Sao_Paulo';

export const novoToken = (salaoId: number) => `${salaoId}.${randomBytes(18).toString('base64url')}`;
export const salaoDoToken = (token: string): number | null => {
  const m = /^(\d{1,9})\.[A-Za-z0-9_-]{20,40}$/.exec(token);
  return m ? Number(m[1]) : null;
};

export const telefoneWhatsapp = (tel: string) => {
  const d = String(tel ?? '').replace(/\D/g, '');
  return d.length === 10 || d.length === 11 ? `55${d}` : d;
};

export const linkResposta = (token: string) =>
  `${(process.env.PUBLIC_SITE_URL || 'http://localhost:5173').replace(/\/$/, '')}/r/${token}`;

const quando = (d: Date) =>
  d.toLocaleString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: FUSO });

const primeiroNome = (nome: string) => String(nome ?? '').trim().split(/\s+/)[0] || 'tudo bem';

export interface ReguaConfig {
  lembreteAtivo: boolean;
  lembreteHoras: number;
  npsAtivo: boolean;
  npsHorasApos: number;
  retornoAtivo: boolean;
  retornoAntecedenciaDias: number;
}

export const lerConfig = (s: any): ReguaConfig => ({
  lembreteAtivo: s.regua_lembrete_ativo,
  lembreteHoras: s.regua_lembrete_horas,
  npsAtivo: s.regua_nps_ativo,
  npsHorasApos: s.regua_nps_horas_apos,
  retornoAtivo: s.regua_retorno_ativo,
  retornoAntecedenciaDias: s.regua_retorno_antecedencia_dias,
});

const inserir = async (
  client: PoolClient,
  tenantId: number,
  e: { tipo: string; chave: string; clienteId: number; agendamentoId?: number | null; servicoId?: number | null; telefone: string; texto: (link: string) => string; agendarPara?: Date }
) => {
  const token = novoToken(tenantId);
  const r = await client.query(
    `INSERT INTO regua_envios (salao_id, tipo, chave, cliente_id, agendamento_id, servico_id, token, telefone, texto, agendar_para)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (salao_id, chave) DO NOTHING RETURNING id`,
    [tenantId, e.tipo, e.chave, e.clienteId, e.agendamentoId ?? null, e.servicoId ?? null, token,
      telefoneWhatsapp(e.telefone), e.texto(linkResposta(token)), e.agendarPara ?? new Date()]
  );
  return r.rowCount ?? 0;
};

// Grava os disparos devidos agora. Idempotente: rodar de novo não duplica.
export const planejarRegua = async (client: PoolClient, tenantId: number, agora = new Date()) => {
  const { rows: [s] } = await client.query(`SELECT * FROM saloes WHERE id = $1`, [tenantId]);
  const cfg = lerConfig(s);
  const nomeSalao = s.nome_unidade || s.nome;
  let criados = 0;

  if (cfg.lembreteAtivo) {
    const { rows } = await client.query(
      `SELECT a.id, a.inicio, a.cliente_id, c.nome, c.telefone, sv.nome_mostra AS servico, u.nome AS profissional
       FROM agendamentos a JOIN clientes c ON c.id = a.cliente_id JOIN servicos sv ON sv.id = a.servico_id
       JOIN profissionais p ON p.id = a.profissional_id JOIN usuarios u ON u.id = p.usuario_id
       WHERE a.status = 'confirmado' AND a.confirmado_cliente_em IS NULL AND c.aceita_mensagens
         AND a.inicio > $1 AND a.inicio <= $1::timestamptz + make_interval(hours => $2)`,
      [agora, cfg.lembreteHoras]
    );
    for (const a of rows) {
      criados += await inserir(client, tenantId, {
        tipo: 'lembrete', chave: `lembrete:${a.id}`, clienteId: a.cliente_id, agendamentoId: a.id, telefone: a.telefone,
        texto: (link) =>
          `Olá, ${primeiroNome(a.nome)}! Lembrete do ${nomeSalao}: ${a.servico} com ${primeiroNome(a.profissional)} ${quando(new Date(a.inicio))}.\n` +
          `Confirme com um clique: ${link}`,
      });
    }
  }

  if (cfg.npsAtivo) {
    const { rows } = await client.query(
      `SELECT a.id, a.cliente_id, a.fim, c.nome, c.telefone FROM agendamentos a JOIN clientes c ON c.id = a.cliente_id
       WHERE a.status = 'concluido' AND c.aceita_mensagens
         AND a.fim <= $1::timestamptz - make_interval(hours => $2) AND a.fim > $1::timestamptz - interval '7 days'
         AND NOT EXISTS (SELECT 1 FROM nps_respostas n WHERE n.agendamento_id = a.id)`,
      [agora, cfg.npsHorasApos]
    );
    for (const a of rows) {
      criados += await inserir(client, tenantId, {
        tipo: 'nps', chave: `nps:${a.id}`, clienteId: a.cliente_id, agendamentoId: a.id, telefone: a.telefone,
        texto: (link) =>
          `${primeiroNome(a.nome)}, obrigado pela visita ao ${nomeSalao}! De 0 a 10, quanto você nos indicaria a uma amiga? Responda aqui: ${link}`,
      });
    }
  }

  if (cfg.retornoAtivo) {
    const { rows } = await client.query(
      `SELECT c.id AS cliente_id, c.nome, c.telefone, sv.id AS servico_id, sv.nome_mostra AS servico,
              MAX(a.inicio) AS ultima, sv.tempo_retorno_dias
       FROM agendamentos a JOIN clientes c ON c.id = a.cliente_id JOIN servicos sv ON sv.id = a.servico_id
       WHERE a.status = 'concluido' AND sv.tempo_retorno_dias IS NOT NULL AND c.aceita_mensagens
         AND NOT EXISTS (SELECT 1 FROM agendamentos f WHERE f.cliente_id = c.id AND f.status = 'confirmado' AND f.inicio > $1)
       GROUP BY c.id, c.nome, c.telefone, sv.id, sv.nome_mostra, sv.tempo_retorno_dias
       HAVING MAX(a.inicio) + make_interval(days => sv.tempo_retorno_dias - $2) <= $1
          AND MAX(a.inicio) + make_interval(days => sv.tempo_retorno_dias + 60) > $1`,
      [agora, cfg.retornoAntecedenciaDias]
    );
    const linkAgenda = `${(process.env.PUBLIC_SITE_URL || 'http://localhost:5173').replace(/\/$/, '')}/s/${s.slug ?? ''}`;
    for (const r of rows) {
      const dia = new Date(r.ultima).toISOString().slice(0, 10);
      criados += await inserir(client, tenantId, {
        tipo: 'retorno', chave: `retorno:${r.cliente_id}:${r.servico_id}:${dia}`, clienteId: r.cliente_id, servicoId: r.servico_id,
        telefone: r.telefone,
        texto: () =>
          `Oi, ${primeiroNome(r.nome)}! Já está na hora de renovar seu ${r.servico} no ${nomeSalao}. Agende quando quiser: ${linkAgenda}`,
      });
    }
  }
  return criados;
};

// Envia as pendentes. A chamada externa fica fora de transação.
export const enviarPendentes = async (tenantId: number, limite = 50) => {
  const { rows: [canal] } = await queryWithTenant(
    tenantId,
    `SELECT s.whatsapp_phone_number_id, (SELECT access_token FROM whatsapp_instancias LIMIT 1) AS access_token
     FROM saloes s WHERE s.id = $1`,
    [tenantId]
  );
  const { rows } = await queryWithTenant(
    tenantId,
    `UPDATE regua_envios SET tentativas = tentativas + 1
     WHERE id IN (SELECT id FROM regua_envios WHERE status = 'pendente' AND agendar_para <= now() ORDER BY agendar_para LIMIT $1 FOR UPDATE SKIP LOCKED)
     RETURNING id, telefone, texto, tentativas`,
    [limite]
  );
  let enviados = 0;
  for (const e of rows) {
    if (!canal?.whatsapp_phone_number_id) {
      await queryWithTenant(tenantId, `UPDATE regua_envios SET status = 'sem_canal', erro = 'WhatsApp da unidade não configurado.' WHERE id = $1`, [e.id]);
      continue;
    }
    try {
      await enviarTexto(
        { phoneNumberId: canal.whatsapp_phone_number_id, accessToken: canal.access_token ?? process.env.WHATSAPP_ACCESS_TOKEN ?? null },
        e.telefone,
        e.texto
      );
      await queryWithTenant(tenantId, `UPDATE regua_envios SET status = 'enviado', enviado_em = now(), erro = NULL WHERE id = $1`, [e.id]);
      enviados++;
    } catch (err: any) {
      await queryWithTenant(
        tenantId,
        `UPDATE regua_envios SET status = CASE WHEN tentativas >= 3 THEN 'falhou' ELSE 'pendente' END, erro = $2,
           agendar_para = now() + interval '15 minutes' WHERE id = $1`,
        [e.id, String(err?.message ?? err).slice(0, 500)]
      );
    }
  }
  return { processados: rows.length, enviados };
};

// Lembrete de um agendamento cancelado ou já confirmado não sai mais.
const cancelarObsoletos = (client: PoolClient) =>
  client.query(
    `UPDATE regua_envios e SET status = 'cancelado' FROM agendamentos a
     WHERE e.agendamento_id = a.id AND e.tipo = 'lembrete' AND e.status = 'pendente'
       AND (a.status <> 'confirmado' OR a.confirmado_cliente_em IS NOT NULL)`
  );

export const rodarRegua = async (tenantId: number, agora = new Date()) => {
  const criados = await withTenantTransaction(tenantId, async (client) => {
    await cancelarObsoletos(client);
    return planejarRegua(client, tenantId, agora);
  });
  const envio = await enviarPendentes(tenantId);
  return { criados, ...envio };
};

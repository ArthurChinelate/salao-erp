import { Request, Response } from 'express';
import { pool, queryWithTenant, withTenantTransaction } from '../config/db';
import { lerConfig, rodarRegua, salaoDoToken } from '../regua/regua';


// ---------- Equipe (gestor/recepção) ----------

export const getConfigRegua = async (req: Request, res: Response) => {
  const { rows: [s] } = await pool.query(`SELECT * FROM saloes WHERE id = $1`, [req.user!.tenantId]);
  res.json({ ...lerConfig(s), whatsappConfigurado: !!s.whatsapp_phone_number_id });
};

export const setConfigRegua = async (req: Request, res: Response) => {
  const b = req.body ?? {};
  const bool = (v: unknown) => (typeof v === 'boolean' ? v : null);
  const int = (v: unknown, min: number, max: number) => {
    if (v === undefined || v === null) return null;
    const x = Number(v);
    if (!Number.isInteger(x) || x < min || x > max) throw new Error('faixa');
    return x;
  };
  try {
    const params = [
      req.user!.tenantId,
      bool(b.lembreteAtivo), int(b.lembreteHoras, 1, 168), bool(b.npsAtivo), int(b.npsHorasApos, 0, 72),
      bool(b.retornoAtivo), int(b.retornoAntecedenciaDias, 0, 30),
    ];
    await pool.query(
      `UPDATE saloes SET regua_lembrete_ativo = COALESCE($2, regua_lembrete_ativo), regua_lembrete_horas = COALESCE($3, regua_lembrete_horas),
         regua_nps_ativo = COALESCE($4, regua_nps_ativo), regua_nps_horas_apos = COALESCE($5, regua_nps_horas_apos),
         regua_retorno_ativo = COALESCE($6, regua_retorno_ativo), regua_retorno_antecedencia_dias = COALESCE($7, regua_retorno_antecedencia_dias)
       WHERE id = $1`,
      params
    );
  } catch {
    return res.status(400).json({ error: 'Valores fora da faixa: lembrete 1–168 h, NPS 0–72 h, retorno 0–30 dias.' });
  }
  return getConfigRegua(req, res);
};

export const listEnvios = async (req: Request, res: Response) => {
  const status = typeof req.query.status === 'string' ? req.query.status : null;
  const { rows } = await queryWithTenant(
    req.user!.tenantId,
    `SELECT e.id, e.tipo, e.status, e.telefone, e.texto, e.agendar_para, e.enviado_em, e.respondido_em, e.resposta, e.erro,
            e.cliente_id, c.nome AS cliente, e.agendamento_id
     FROM regua_envios e JOIN clientes c ON c.id = e.cliente_id
     WHERE ($1::text IS NULL OR e.status = $1) ORDER BY e.agendar_para DESC LIMIT 200`,
    [status]
  );
  res.json(rows.map((e) => ({
    id: e.id, tipo: e.tipo, status: e.status, clienteId: e.cliente_id, cliente: e.cliente, telefone: e.telefone, texto: e.texto,
    agendamentoId: e.agendamento_id, agendarPara: e.agendar_para, enviadoEm: e.enviado_em, respondidoEm: e.respondido_em,
    resposta: e.resposta, erro: e.erro,
    // Sem canal próprio: a recepção manda pelo próprio WhatsApp com a mensagem pronta.
    waMe: `https://wa.me/${e.telefone}?text=${encodeURIComponent(e.texto)}`,
  })));
};

// Envio manual feito pela recepção (wa.me) para uma linha 'sem_canal'/'falhou'.
export const marcarEnviado = async (req: Request, res: Response) => {
  const { rowCount } = await queryWithTenant(
    req.user!.tenantId,
    `UPDATE regua_envios SET status = 'enviado', enviado_em = now(), erro = 'enviado manualmente'
     WHERE id = $1 AND status IN ('sem_canal', 'falhou', 'pendente')`,
    [req.params.id]
  );
  if (!rowCount) return res.status(404).json({ error: 'Envio não encontrado ou já enviado.' });
  res.status(204).end();
};

export const processarRegua = async (req: Request, res: Response) => {
  try {
    res.json(await rodarRegua(req.user!.tenantId));
  } catch (e) {
    console.error('[ERROR] régua:', e);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// NPS = % promotores (9–10) − % detratores (0–6), no período e por profissional.
export const getNps = async (req: Request, res: Response) => {
  const dias = Math.min(Math.max(Number(req.query.dias) || 90, 1), 730);
  const { rows } = await queryWithTenant(
    req.user!.tenantId,
    `SELECT r.nota, r.comentario, r.respondido_em, r.profissional_id, u.nome AS profissional, c.nome AS cliente
     FROM nps_respostas r JOIN clientes c ON c.id = r.cliente_id
     LEFT JOIN profissionais p ON p.id = r.profissional_id LEFT JOIN usuarios u ON u.id = p.usuario_id
     WHERE r.respondido_em > now() - make_interval(days => $1) ORDER BY r.respondido_em DESC`,
    [dias]
  );
  const calc = (notas: number[]) => {
    if (!notas.length) return { respostas: 0, nps: null, promotores: 0, neutros: 0, detratores: 0 };
    const p = notas.filter((x) => x >= 9).length;
    const d = notas.filter((x) => x <= 6).length;
    return { respostas: notas.length, nps: Math.round(((p - d) / notas.length) * 100), promotores: p, neutros: notas.length - p - d, detratores: d };
  };
  const porProf = new Map<number, { profissional: string; notas: number[] }>();
  for (const r of rows) {
    if (!r.profissional_id) continue;
    const x = porProf.get(r.profissional_id) ?? { profissional: r.profissional as string, notas: [] as number[] };
    x.notas.push(r.nota);
    porProf.set(r.profissional_id, x);
  }
  res.json({
    ...calc(rows.map((r) => r.nota)),
    porProfissional: [...porProf.entries()].map(([id, v]) => ({ profissionalId: id, profissional: v.profissional, ...calc(v.notas) })),
    comentarios: rows.filter((r) => r.comentario).slice(0, 50).map((r) => ({ cliente: r.cliente, nota: r.nota, comentario: r.comentario, em: r.respondido_em, profissional: r.profissional })),
  });
};

// Opt-out (LGPD) da cliente para mensagens automáticas.
export const setAceitaMensagens = async (req: Request, res: Response) => {
  if (typeof req.body?.aceita !== 'boolean') return res.status(400).json({ error: 'Envie aceita: true/false.' });
  const { rowCount } = await queryWithTenant(req.user!.tenantId, `UPDATE clientes SET aceita_mensagens = $2 WHERE id = $1`, [req.params.clienteId, req.body.aceita]);
  if (!rowCount) return res.status(404).json({ error: 'Cliente não encontrada.' });
  res.status(204).end();
};

// ---------- Público (link do WhatsApp, sem login) ----------

const envioDoToken = async (token: string) => {
  const salaoId = salaoDoToken(token);
  if (!salaoId) return null;
  const { rows: [e] } = await queryWithTenant(
    salaoId,
    `SELECT e.*, a.inicio, a.status AS agendamento_status, a.confirmado_cliente_em, a.profissional_id,
            sv.nome_mostra AS servico, c.nome AS cliente, s.nome AS salao, s.nome_unidade, s.slug
     FROM regua_envios e JOIN clientes c ON c.id = e.cliente_id JOIN saloes s ON s.id = e.salao_id
     LEFT JOIN agendamentos a ON a.id = e.agendamento_id LEFT JOIN servicos sv ON sv.id = COALESCE(a.servico_id, e.servico_id)
     WHERE e.token = $1`,
    [token]
  );
  return e ? { salaoId, e } : null;
};

export const getRespostaPublica = async (req: Request, res: Response) => {
  const r = await envioDoToken(req.params.token as string);
  if (!r) return res.status(404).json({ error: 'Link inválido ou expirado.' });
  const { e } = r;
  const nps = e.tipo === 'nps'
    ? (await queryWithTenant(r.salaoId, `SELECT nota FROM nps_respostas WHERE agendamento_id = $1`, [e.agendamento_id])).rows[0]
    : null;
  res.json({
    tipo: e.tipo, salao: e.nome_unidade && e.nome_unidade !== 'Matriz' ? `${e.salao} · ${e.nome_unidade}` : e.salao, slug: e.slug,
    cliente: String(e.cliente).split(' ')[0], servico: e.servico, inicio: e.inicio,
    confirmado: !!e.confirmado_cliente_em, cancelado: e.agendamento_status === 'cancelado', notaNps: nps?.nota ?? null,
  });
};

export const confirmarPublico = async (req: Request, res: Response) => {
  const r = await envioDoToken(req.params.token as string);
  if (!r || r.e.tipo !== 'lembrete') return res.status(404).json({ error: 'Link inválido.' });
  if (r.e.agendamento_status !== 'confirmado') return res.status(409).json({ error: 'Este horário não está mais ativo. Fale com o salão.' });
  if (new Date(r.e.inicio) < new Date()) return res.status(409).json({ error: 'Este horário já passou.' });
  await withTenantTransaction(r.salaoId, async (client) => {
    await client.query(`UPDATE agendamentos SET confirmado_cliente_em = COALESCE(confirmado_cliente_em, now()) WHERE id = $1`, [r.e.agendamento_id]);
    await client.query(`UPDATE regua_envios SET respondido_em = COALESCE(respondido_em, now()), resposta = 'confirmado' WHERE id = $1`, [r.e.id]);
  });
  res.json({ confirmado: true });
};

export const responderNpsPublico = async (req: Request, res: Response) => {
  const nota = Number(req.body?.nota);
  if (!Number.isInteger(nota) || nota < 0 || nota > 10) return res.status(400).json({ error: 'Dê uma nota de 0 a 10.' });
  const r = await envioDoToken(req.params.token as string);
  if (!r || r.e.tipo !== 'nps') return res.status(404).json({ error: 'Link inválido.' });
  const comentario = req.body?.comentario ? String(req.body.comentario).trim().slice(0, 1000) : null;
  try {
    await withTenantTransaction(r.salaoId, async (client) => {
      await client.query(
        `INSERT INTO nps_respostas (salao_id, agendamento_id, cliente_id, profissional_id, nota, comentario) VALUES ($1, $2, $3, $4, $5, $6)`,
        [r.salaoId, r.e.agendamento_id, r.e.cliente_id, r.e.profissional_id, nota, comentario]
      );
      await client.query(`UPDATE regua_envios SET respondido_em = now(), resposta = $2 WHERE id = $1`, [r.e.id, String(nota)]);
    });
  } catch (e: any) {
    if (e?.code === '23505') return res.status(409).json({ error: 'Você já respondeu. Obrigado!' });
    throw e;
  }
  res.status(201).json({ obrigado: true, nota });
};


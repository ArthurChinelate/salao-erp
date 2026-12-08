import { Request, Response } from 'express';
import { queryWithTenant } from '../config/db';

export type Prioridade = 'alta' | 'media' | 'baixa';

// Heurística de prioridade (não definida com exatidão em requisitos.md):
// razão = dias em atraso / prazo esperado. >=2x => alta, >=1.5x => média, senão baixa.
export const prioridadeVencido = (diasDesdeUltimaVisita: number, tempoRetornoDias: number): Prioridade => {
  const razao = diasDesdeUltimaVisita / tempoRetornoDias;
  if (razao >= 2) return 'alta';
  if (razao >= 1.5) return 'media';
  return 'baixa';
};

export const inicioDoMes = () => {
  const inicio = new Date();
  inicio.setDate(1);
  inicio.setHours(0, 0, 0, 0);
  return inicio;
};

// Módulo 5 "Reengajamento": who is vencido is computed on read from
// agendamentos + servicos.tempo_retorno_dias (no denormalized table). One row
// per cliente — their most-overdue serviço. Clientes who already have a
// future confirmed booking are left out: they've come back on their own and
// shouldn't be nagged. Shared by the Dashboard card and the CRM screen so the
// two never disagree on the count.
export const listarVencidos = async (tenantId: number) => {
  const result = await queryWithTenant(
    tenantId,
    `SELECT vencidos.*, contato.ultimo_contato FROM (
       SELECT DISTINCT ON (c.id)
         c.id AS cliente_id, c.nome AS cliente_nome, c.telefone AS cliente_telefone,
         s.nome_mostra AS servico_nome, MAX(a.inicio) AS ultima_visita, s.tempo_retorno_dias,
         EXTRACT(EPOCH FROM (now() - MAX(a.inicio))) / 86400 AS dias_desde_ultima_visita
       FROM agendamentos a
       JOIN clientes c ON c.id = a.cliente_id
       JOIN servicos s ON s.id = a.servico_id
       WHERE a.status = 'concluido' AND s.tempo_retorno_dias IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM agendamentos futuro
           WHERE futuro.cliente_id = c.id AND futuro.status = 'confirmado' AND futuro.inicio > now()
         )
       GROUP BY c.id, c.nome, c.telefone, s.id, s.nome_mostra, s.tempo_retorno_dias
       HAVING now() - MAX(a.inicio) > (s.tempo_retorno_dias || ' days')::interval
       ORDER BY c.id, dias_desde_ultima_visita DESC
     ) vencidos
     LEFT JOIN LATERAL (
       SELECT MAX(enviado_em) AS ultimo_contato FROM mensagens_reengajamento m
       WHERE m.cliente_id = vencidos.cliente_id
     ) contato ON true
     ORDER BY dias_desde_ultima_visita DESC`
  );

  return result.rows.map((r) => {
    const dias = Number(r.dias_desde_ultima_visita);
    return {
      clienteId: r.cliente_id as number,
      clienteNome: r.cliente_nome as string,
      clienteTelefone: r.cliente_telefone as string,
      servicoNome: r.servico_nome as string,
      ultimaVisita: r.ultima_visita as Date,
      diasDesdeUltimaVisita: Math.floor(dias),
      prioridade: prioridadeVencido(dias, Number(r.tempo_retorno_dias)),
      ultimoContato: (r.ultimo_contato as Date | null) ?? null,
    };
  });
};

export const contarMensagensDoMes = async (tenantId: number) => {
  const result = await queryWithTenant(
    tenantId,
    `SELECT COUNT(*) FROM mensagens_reengajamento WHERE enviado_em >= $1`,
    [inicioDoMes()]
  );
  return Number(result.rows[0].count);
};

export const getVencidos = async (req: Request, res: Response) => {
  try {
    const tenantId = req.user!.tenantId;
    const [clientes, mensagensEnviadasMes] = await Promise.all([
      listarVencidos(tenantId),
      contarMensagensDoMes(tenantId),
    ]);
    res.json({ clientes, mensagensEnviadasMes });
  } catch (error) {
    console.error('[ERROR] Falha ao listar clientes vencidos:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Registra que a recepção enviou a mensagem de reengajamento (via wa.me,
// fora do sistema — não há integração com WhatsApp). Prioridade é
// recalculada no servidor, não confiada ao cliente.
export const registrarContato = async (req: Request, res: Response) => {
  try {
    const tenantId = req.user!.tenantId;
    const clienteId = Number(req.params.clienteId);
    const vencido = (await listarVencidos(tenantId)).find((v) => v.clienteId === clienteId);
    if (!vencido) {
      return res.status(404).json({ error: 'Cliente não encontrado entre os vencidos.' });
    }

    const result = await queryWithTenant(
      tenantId,
      `INSERT INTO mensagens_reengajamento (salao_id, cliente_id, prioridade, enviado_por)
       VALUES ($1, $2, $3, $4)
       RETURNING enviado_em`,
      [tenantId, clienteId, vencido.prioridade, req.user!.id]
    );
    res.status(201).json({ clienteId, enviadoEm: result.rows[0].enviado_em });
  } catch (error) {
    console.error('[ERROR] Falha ao registrar contato de reengajamento:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

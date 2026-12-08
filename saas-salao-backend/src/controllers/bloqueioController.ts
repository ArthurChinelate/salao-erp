import { Request, Response } from 'express';
import { queryWithTenant, withTenantTransaction } from '../config/db';
import { resolverProfissional, paraMinutos } from './horarioProfissionalController';
import { BLOQUEIO_COLUNAS, BloqueioRow, bloqueioNoIntervalo } from '../agendamento/bloqueios';

// Horários fechados of one profissional (bloqueios_profissionais): the
// profissional closes parts of their own hours (lunch every terça 12–14, an
// afternoon off), the gestor can do it for anyone, recepção only sees them.
// :id is a profissionais.id or "me", resolved like the horários routes.

const HORA_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATA_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MOTIVO_MAX = 60;
// How far ahead a new block is checked against agendamentos already booked.
const DIAS_AVISO = 90;

export const shapeBloqueio = (b: BloqueioRow) => ({
  id: b.id,
  diaSemana: b.dia_semana,
  data: b.data,
  inicio: b.inicio,
  fim: b.fim,
  motivo: b.motivo,
});

// Agendamentos already booked in the coming DIAS_AVISO days that the given
// blocks now cover. They stay booked; the response just tells whoever closed
// the time so they can remarcar them.
const atendimentosNoHorario = async (tenantId: number, profissionalId: number, bloqueios: BloqueioRow[]) => {
  const agora = new Date();
  const limite = new Date(agora.getTime() + DIAS_AVISO * 86_400_000);
  const result = await queryWithTenant(
    tenantId,
    `SELECT a.id, a.inicio, a.fim, c.nome AS cliente_nome
     FROM agendamentos a JOIN clientes c ON c.id = a.cliente_id
     WHERE a.profissional_id = $1 AND a.status = 'confirmado' AND a.fim > $2 AND a.inicio < $3
     ORDER BY a.inicio`,
    [profissionalId, agora, limite]
  );
  return result.rows
    .filter((a) => bloqueioNoIntervalo(bloqueios, new Date(a.inicio), new Date(a.fim)))
    .map((a) => ({ id: a.id, inicio: a.inicio, fim: a.fim, clienteNome: a.cliente_nome }));
};

const validarHorario = (inicio: unknown, fim: unknown, motivo: unknown) => {
  if (typeof inicio !== 'string' || typeof fim !== 'string' || !HORA_REGEX.test(inicio) || !HORA_REGEX.test(fim)) {
    return 'inicio e fim são obrigatórios (HH:MM).';
  }
  if (paraMinutos(inicio) >= paraMinutos(fim)) return 'O início deve ser antes do fim.';
  if (motivo !== undefined && motivo !== null && (typeof motivo !== 'string' || motivo.length > MOTIVO_MAX)) {
    return `O motivo pode ter até ${MOTIVO_MAX} caracteres.`;
  }
  return null;
};

// GET /api/profissionais/:id/bloqueios — every weekly block, plus one-day
// blocks from today on.
export const listBloqueios = async (req: Request, res: Response) => {
  try {
    const profissionalId = await resolverProfissional(req, res);
    if (profissionalId === null) return;
    const result = await queryWithTenant(
      req.user!.tenantId,
      `SELECT ${BLOQUEIO_COLUNAS} FROM bloqueios_profissionais
       WHERE profissional_id = $1 AND (data IS NULL OR data >= current_date)
       ORDER BY data NULLS FIRST, dia_semana, inicio`,
      [profissionalId]
    );
    res.json(result.rows.map(shapeBloqueio));
  } catch (error) {
    console.error('[ERROR] Falha ao listar horários fechados:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// POST /api/profissionais/:id/bloqueios — body { diasSemana: number[] } for
// every week on those weekdays, or { data: "YYYY-MM-DD" } for one day; plus
// { inicio, fim, motivo? }. One row per weekday.
export const createBloqueio = async (req: Request, res: Response) => {
  const { diasSemana, data, inicio, fim } = req.body;
  const motivo = typeof req.body.motivo === 'string' ? req.body.motivo.trim() || null : req.body.motivo ?? null;

  const erro = validarHorario(inicio, fim, motivo);
  if (erro) return res.status(400).json({ error: erro });

  const semanal = Array.isArray(diasSemana) && diasSemana.length > 0;
  if (semanal === Boolean(data)) {
    return res.status(400).json({ error: 'Informe os dias da semana (toda semana) ou uma data (só um dia).' });
  }
  if (semanal && (new Set(diasSemana).size !== diasSemana.length || diasSemana.some((d: unknown) => !Number.isInteger(d) || (d as number) < 0 || (d as number) > 6))) {
    return res.status(400).json({ error: 'diasSemana inválido.' });
  }
  if (!semanal && (typeof data !== 'string' || !DATA_REGEX.test(data) || Number.isNaN(Date.parse(data)))) {
    return res.status(400).json({ error: 'data inválida (AAAA-MM-DD).' });
  }

  try {
    const profissionalId = await resolverProfissional(req, res);
    if (profissionalId === null) return;
    const tenantId = req.user!.tenantId;

    const criados = await withTenantTransaction(tenantId, async (client) => {
      const linhas: BloqueioRow[] = [];
      for (const dia of semanal ? (diasSemana as number[]) : [null]) {
        const result = await client.query(
          `INSERT INTO bloqueios_profissionais (salao_id, profissional_id, dia_semana, data, inicio, fim, motivo)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING ${BLOQUEIO_COLUNAS}`,
          [tenantId, profissionalId, dia, semanal ? null : data, inicio, fim, motivo]
        );
        linhas.push(result.rows[0]);
      }
      return linhas;
    });

    res.status(201).json({
      bloqueios: criados.map(shapeBloqueio),
      atendimentosNoHorario: await atendimentosNoHorario(tenantId, profissionalId, criados),
    });
  } catch (error) {
    console.error('[ERROR] Falha ao fechar horário:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// PUT /api/profissionais/:id/bloqueios/:bloqueioId — new { inicio, fim, motivo? }.
export const updateBloqueio = async (req: Request, res: Response) => {
  const { inicio, fim } = req.body;
  const motivo = typeof req.body.motivo === 'string' ? req.body.motivo.trim() || null : req.body.motivo ?? null;
  const erro = validarHorario(inicio, fim, motivo);
  if (erro) return res.status(400).json({ error: erro });

  try {
    const profissionalId = await resolverProfissional(req, res);
    if (profissionalId === null) return;
    const tenantId = req.user!.tenantId;
    const result = await queryWithTenant(
      tenantId,
      `UPDATE bloqueios_profissionais SET inicio = $1, fim = $2, motivo = $3
       WHERE id = $4 AND profissional_id = $5
       RETURNING ${BLOQUEIO_COLUNAS}`,
      [inicio, fim, motivo, Number(req.params.bloqueioId), profissionalId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Horário fechado não encontrado.' });
    res.json({
      bloqueio: shapeBloqueio(result.rows[0]),
      atendimentosNoHorario: await atendimentosNoHorario(tenantId, profissionalId, result.rows),
    });
  } catch (error) {
    console.error('[ERROR] Falha ao atualizar horário fechado:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// DELETE /api/profissionais/:id/bloqueios/:bloqueioId — reopens that time.
export const deleteBloqueio = async (req: Request, res: Response) => {
  try {
    const profissionalId = await resolverProfissional(req, res);
    if (profissionalId === null) return;
    const result = await queryWithTenant(
      req.user!.tenantId,
      `DELETE FROM bloqueios_profissionais WHERE id = $1 AND profissional_id = $2 RETURNING id`,
      [Number(req.params.bloqueioId), profissionalId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Horário fechado não encontrado.' });
    res.status(204).send();
  } catch (error) {
    console.error('[ERROR] Falha ao reabrir horário:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

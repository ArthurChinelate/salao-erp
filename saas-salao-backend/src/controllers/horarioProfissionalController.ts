import { Request, Response } from 'express';
import { queryWithTenant, withTenantTransaction } from '../config/db';
import { getProfissionalIdDoUsuario } from './agendamentoController';

const HORA_REGEX = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

interface HorarioProfissionalInput {
  diaSemana: number;
  trabalha: boolean;
  inicio: string | null;
  fim: string | null;
}

// "HH:MM" or "HH:MM:SS" (pg's time output) → minutes since midnight.
export const paraMinutos = (hora: string) => {
  const [h, m] = hora.split(':').map(Number);
  return h * 60 + m;
};

export interface HorarioSalaoDia {
  aberto: boolean;
  abertura: string | null;
  fechamento: string | null;
}

export interface HorarioProfissionalDia {
  trabalha: boolean;
  inicio: string | null;
  fim: string | null;
}

// The window a profissional can actually be booked on one weekday, from
// that weekday's rows. Their own hours (Meus horários / Equipe) win over
// the salão's: a profissional who set hours is bookable in them even
// before opening, after closing or on a day the salão is closed. One who
// never set any follows the salão's opening hours. null = not bookable that
// day, with the reason. Pure, so the public Agenda can run it over months
// of days without a query per day.
export const janelaDoDia = (salao: HorarioSalaoDia | undefined, prof: HorarioProfissionalDia | undefined) => {
  if (prof) {
    if (!prof.trabalha || !prof.inicio || !prof.fim) {
      return { janela: null, motivo: 'Profissional de folga neste dia.' };
    }
    const inicio = paraMinutos(prof.inicio);
    const fim = paraMinutos(prof.fim);
    if (inicio >= fim) {
      return { janela: null, motivo: 'Profissional de folga neste dia.' };
    }
    return { janela: { inicio, fim }, motivo: null };
  }
  if (!salao || !salao.aberto || !salao.abertura || !salao.fechamento) {
    return { janela: null, motivo: 'Fechado.' };
  }
  return { janela: { inicio: paraMinutos(salao.abertura), fim: paraMinutos(salao.fechamento) }, motivo: null };
};

// janelaDoDia for one profissional on one weekday, read from the database.
export const getJanelaDoProfissional = async (tenantId: number, profissionalId: number, diaSemana: number) => {
  const salaoResult = await queryWithTenant(
    tenantId,
    `SELECT aberto, abertura, fechamento FROM horarios_funcionamento WHERE dia_semana = $1`,
    [diaSemana]
  );
  const profResult = await queryWithTenant(
    tenantId,
    `SELECT trabalha, inicio, fim FROM horarios_profissionais WHERE profissional_id = $1 AND dia_semana = $2`,
    [profissionalId, diaSemana]
  );
  return janelaDoDia(salaoResult.rows[0], profResult.rows[0]);
};

// Resolves :id ("me" or a numeric profissionais.id) and enforces that a
// profissional only touches their own schedule. Sends the error response
// itself and returns null when the request can't proceed.
export const resolverProfissional = async (req: Request, res: Response) => {
  const { tenantId, id: usuarioId, papel } = req.user!;
  const proprioId = papel === 'profissional' ? await getProfissionalIdDoUsuario(tenantId, usuarioId) : null;

  if (req.params.id === 'me') {
    if (proprioId === null) {
      res.status(404).json({ error: 'Usuário não é um profissional.' });
      return null;
    }
    return proprioId as number;
  }

  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: 'id inválido.' });
    return null;
  }
  if (papel === 'profissional' && id !== proprioId) {
    res.status(403).json({ error: 'Você só pode acessar o seu próprio horário.' });
    return null;
  }
  const existe = await queryWithTenant(tenantId, `SELECT 1 FROM profissionais WHERE id = $1`, [id]);
  if (existe.rows.length === 0) {
    res.status(404).json({ error: 'Profissional não encontrado.' });
    return null;
  }
  return id;
};

// GET /api/profissionais/:id/horarios — always 7 days. personalizado=false
// means they follow the salão's hours (those are what's returned then).
export const getHorariosProfissional = async (req: Request, res: Response) => {
  try {
    const profissionalId = await resolverProfissional(req, res);
    if (profissionalId === null) return;

    const salaoResult = await queryWithTenant(
      req.user!.tenantId,
      `SELECT dia_semana, aberto, abertura, fechamento FROM horarios_funcionamento ORDER BY dia_semana`
    );
    const profResult = await queryWithTenant(
      req.user!.tenantId,
      `SELECT dia_semana, trabalha, inicio, fim FROM horarios_profissionais
       WHERE profissional_id = $1 ORDER BY dia_semana`,
      [profissionalId]
    );

    const salao = salaoResult.rows.map((r) => ({
      diaSemana: r.dia_semana,
      aberto: r.aberto,
      abertura: r.abertura,
      fechamento: r.fechamento,
    }));
    const personalizado = profResult.rows.length > 0;
    const horarios = personalizado
      ? profResult.rows.map((r) => ({ diaSemana: r.dia_semana, trabalha: r.trabalha, inicio: r.inicio, fim: r.fim }))
      : salao.map((s) => ({ diaSemana: s.diaSemana, trabalha: s.aberto, inicio: s.abertura, fim: s.fechamento }));

    res.json({ profissionalId, personalizado, horarios, salao });
  } catch (error) {
    console.error('[ERROR] Falha ao buscar horários do profissional:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// PUT /api/profissionais/:id/horarios — replaces the whole week.
export const updateHorariosProfissional = async (req: Request, res: Response) => {
  const { horarios } = req.body as { horarios?: HorarioProfissionalInput[] };

  if (!Array.isArray(horarios) || horarios.length !== 7) {
    return res.status(400).json({ error: 'horarios deve ser uma lista com os 7 dias da semana.' });
  }
  const dias = new Set<number>();
  for (const h of horarios) {
    if (!Number.isInteger(h.diaSemana) || h.diaSemana < 0 || h.diaSemana > 6 || dias.has(h.diaSemana)) {
      return res.status(400).json({ error: 'diaSemana inválido ou repetido.' });
    }
    dias.add(h.diaSemana);
    if (h.trabalha) {
      if (!h.inicio || !h.fim || !HORA_REGEX.test(h.inicio) || !HORA_REGEX.test(h.fim)) {
        return res.status(400).json({ error: `Dia ${h.diaSemana}: início e fim são obrigatórios quando trabalha.` });
      }
      if (paraMinutos(h.inicio) >= paraMinutos(h.fim)) {
        return res.status(400).json({ error: `Dia ${h.diaSemana}: o início deve ser antes do fim.` });
      }
    }
  }

  try {
    const profissionalId = await resolverProfissional(req, res);
    if (profissionalId === null) return;

    const tenantId = req.user!.tenantId;
    await withTenantTransaction(tenantId, async (client) => {
      await client.query(`DELETE FROM horarios_profissionais WHERE profissional_id = $1`, [profissionalId]);
      for (const h of horarios) {
        await client.query(
          `INSERT INTO horarios_profissionais (salao_id, profissional_id, dia_semana, trabalha, inicio, fim)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [tenantId, profissionalId, h.diaSemana, h.trabalha, h.trabalha ? h.inicio : null, h.trabalha ? h.fim : null]
        );
      }
    });
    res.json({ ok: true });
  } catch (error) {
    console.error('[ERROR] Falha ao atualizar horários do profissional:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// DELETE /api/profissionais/:id/horarios — back to following the salão's hours.
export const resetHorariosProfissional = async (req: Request, res: Response) => {
  try {
    const profissionalId = await resolverProfissional(req, res);
    if (profissionalId === null) return;

    await queryWithTenant(req.user!.tenantId, `DELETE FROM horarios_profissionais WHERE profissional_id = $1`, [
      profissionalId,
    ]);
    res.status(204).send();
  } catch (error) {
    console.error('[ERROR] Falha ao redefinir horários do profissional:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

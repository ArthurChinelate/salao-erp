import { Request, Response } from 'express';
import { queryWithTenant } from '../config/db';

export const listHorarios = async (req: Request, res: Response) => {
  try {
    const result = await queryWithTenant(
      req.user!.tenantId,
      `SELECT dia_semana, aberto, abertura, fechamento FROM horarios_funcionamento ORDER BY dia_semana`
    );
    res.json(
      result.rows.map((r) => ({
        diaSemana: r.dia_semana,
        aberto: r.aberto,
        abertura: r.abertura,
        fechamento: r.fechamento,
      }))
    );
  } catch (error) {
    console.error('[ERROR] Falha ao buscar horários de funcionamento:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const updateHorarios = async (req: Request, res: Response) => {
  const { horarios } = req.body as {
    horarios?: { diaSemana: number; aberto: boolean; abertura: string | null; fechamento: string | null }[];
  };

  if (!Array.isArray(horarios) || horarios.length !== 7) {
    return res.status(400).json({ error: 'horarios deve ser uma lista com os 7 dias da semana.' });
  }
  for (const h of horarios) {
    if (!Number.isInteger(h.diaSemana) || h.diaSemana < 0 || h.diaSemana > 6) {
      return res.status(400).json({ error: 'diaSemana inválido.' });
    }
    if (h.aberto && (!h.abertura || !h.fechamento)) {
      return res.status(400).json({ error: `Dia ${h.diaSemana}: abertura e fechamento são obrigatórios quando aberto.` });
    }
  }

  try {
    for (const h of horarios) {
      await queryWithTenant(
        req.user!.tenantId,
        `UPDATE horarios_funcionamento SET aberto = $1, abertura = $2, fechamento = $3 WHERE dia_semana = $4`,
        [h.aberto, h.aberto ? h.abertura : null, h.aberto ? h.fechamento : null, h.diaSemana]
      );
    }
    res.json({ ok: true });
  } catch (error) {
    console.error('[ERROR] Falha ao atualizar horários de funcionamento:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

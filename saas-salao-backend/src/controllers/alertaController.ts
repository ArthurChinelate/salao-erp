import { Request, Response } from 'express';
import { queryWithTenant, withTenantTransaction } from '../config/db';
import { getProfissionalIdDoUsuario } from './agendamentoController';

const MAX_MINUTOS_ATRASO = 240;

// req. §4 "Atenção agora": "profissional que relatou atraso". A profissional
// reports their own delay (their profissionais.id comes from the token, any
// body value is ignored); gestor/recepção can record one on a profissional's
// behalf (e.g. they called the front desk), so for them profissionalId is
// required. Re-reporting replaces the profissional's open atraso instead of
// stacking a second alert ("15 min" then "30 min" should read as 30).
export const reportarAtraso = async (req: Request, res: Response) => {
  try {
    const tenantId = req.user!.tenantId;
    const minutos = Number(req.body.minutos);
    if (!Number.isInteger(minutos) || minutos <= 0 || minutos > MAX_MINUTOS_ATRASO) {
      return res.status(400).json({ error: `Informe o atraso em minutos (1 a ${MAX_MINUTOS_ATRASO}).` });
    }

    let profissionalId: number | null;
    if (req.user!.papel === 'profissional') {
      profissionalId = await getProfissionalIdDoUsuario(tenantId, req.user!.id);
      if (!profissionalId) {
        return res.status(403).json({ error: 'Usuário não está vinculado a um profissional.' });
      }
    } else {
      profissionalId = Number(req.body.profissionalId);
      if (!Number.isInteger(profissionalId) || profissionalId <= 0) {
        return res.status(400).json({ error: 'profissionalId é obrigatório.' });
      }
    }

    const alerta = await withTenantTransaction(tenantId, async (client) => {
      const prof = await client.query(
        `SELECT u.nome FROM profissionais p JOIN usuarios u ON u.id = p.usuario_id
         WHERE p.id = $1 AND p.ativo = true`,
        [profissionalId]
      );
      if (prof.rows.length === 0) {
        return null;
      }
      await client.query(
        `UPDATE alertas SET resolvido = true, resolvido_em = now()
         WHERE tipo = 'atraso_profissional' AND profissional_id = $1 AND resolvido = false`,
        [profissionalId]
      );
      const primeiroNome = prof.rows[0].nome.split(' ')[0];
      const result = await client.query(
        `INSERT INTO alertas (salao_id, tipo, mensagem, severidade, profissional_id, minutos_atraso, criado_por)
         VALUES ($1, 'atraso_profissional', $2, 'medio', $3, $4, $5)
         RETURNING id, criado_em`,
        [tenantId, `${primeiroNome} avisou que vai atrasar ${minutos} min.`, profissionalId, minutos, req.user!.id]
      );
      return result.rows[0];
    });

    if (!alerta) {
      return res.status(404).json({ error: 'Profissional não encontrado.' });
    }
    res.status(201).json({ id: alerta.id, profissionalId, minutos, criadoEm: alerta.criado_em });
  } catch (error) {
    console.error('[ERROR] Falha ao registrar atraso:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const resolverAlerta = async (req: Request, res: Response) => {
  try {
    const result = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE alertas SET resolvido = true, resolvido_em = now()
       WHERE id = $1 AND resolvido = false RETURNING id`,
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Alerta não encontrado.' });
    }
    res.status(204).send();
  } catch (error) {
    console.error('[ERROR] Falha ao resolver alerta:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

import { Request, Response } from 'express';
import { queryWithTenant, withTenantTransaction } from '../config/db';
import { resolverProfissional } from './horarioProfissionalController';
import { ordenarPorConsulta } from '../servicos/ordem';

// Each profissional's own time per serviço (servicos_profissionais.duracao_minutos,
// null = the serviço's default). The gestor can always edit it; a
// profissional only their own, and only when the gestor allowed it
// (profissionais.pode_editar_duracoes).

const DURACAO_MAXIMA = 12 * 60;

class NaoAtendeError extends Error {}

const podeEditar = async (req: Request, profissionalId: number) => {
  const { tenantId, papel } = req.user!;
  if (papel === 'gestor') return true;
  if (papel !== 'profissional') return false;
  const result = await queryWithTenant(tenantId, `SELECT pode_editar_duracoes FROM profissionais WHERE id = $1`, [
    profissionalId,
  ]);
  return result.rows[0]?.pode_editar_duracoes === true;
};

// GET /api/profissionais/:id/duracoes — every active serviço they perform.
export const getDuracoesProfissional = async (req: Request, res: Response) => {
  try {
    const profissionalId = await resolverProfissional(req, res);
    if (profissionalId === null) return;

    const result = await queryWithTenant(
      req.user!.tenantId,
      `SELECT s.id, s.nome_mostra AS nome, s.nome_consulta, s.categoria, s.duracao_minutos AS duracao_padrao, sp.duracao_minutos
       FROM servicos_profissionais sp
       JOIN servicos s ON s.id = sp.servico_id
       WHERE sp.profissional_id = $1 AND s.ativo AND s.removido_em IS NULL`,
      [profissionalId]
    );
    res.json({
      profissionalId,
      podeEditar: await podeEditar(req, profissionalId),
      servicos: ordenarPorConsulta(result.rows).map((r) => ({
        servicoId: r.id,
        nome: r.nome,
        nomeConsulta: r.nome_consulta, // only for the search, never shown
        categoria: r.categoria,
        duracaoPadrao: r.duracao_padrao,
        duracaoMinutos: r.duracao_minutos,
      })),
    });
  } catch (error) {
    console.error('[ERROR] Falha ao buscar durações do profissional:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// PUT /api/profissionais/:id/duracoes — { duracoes: [{ servicoId, duracaoMinutos }] }.
// Only the listed serviços change; duracaoMinutos null = back to the default.
export const updateDuracoesProfissional = async (req: Request, res: Response) => {
  const { duracoes } = req.body as { duracoes?: Array<{ servicoId: number; duracaoMinutos: number | null }> };

  if (!Array.isArray(duracoes)) {
    return res.status(400).json({ error: 'duracoes deve ser uma lista.' });
  }
  for (const d of duracoes) {
    if (!Number.isInteger(d?.servicoId)) {
      return res.status(400).json({ error: 'servicoId inválido.' });
    }
    if (
      d.duracaoMinutos !== null &&
      (!Number.isInteger(d.duracaoMinutos) || d.duracaoMinutos < 1 || d.duracaoMinutos > DURACAO_MAXIMA)
    ) {
      return res.status(400).json({ error: `A duração deve ser de 1 a ${DURACAO_MAXIMA} minutos.` });
    }
  }

  try {
    const profissionalId = await resolverProfissional(req, res);
    if (profissionalId === null) return;
    if (!(await podeEditar(req, profissionalId))) {
      return res.status(403).json({ error: 'O gestor não liberou a edição dos seus tempos de serviço.' });
    }

    // All or nothing: a serviço they don't perform rolls the rest back.
    const naoAtende = await withTenantTransaction(req.user!.tenantId, async (client) => {
      for (const d of duracoes) {
        const result = await client.query(
          `UPDATE servicos_profissionais SET duracao_minutos = $1 WHERE profissional_id = $2 AND servico_id = $3`,
          [d.duracaoMinutos, profissionalId, d.servicoId]
        );
        if (result.rowCount === 0) throw new NaoAtendeError();
      }
      return false;
    }).catch((error) => {
      if (error instanceof NaoAtendeError) return true;
      throw error;
    });
    if (naoAtende) {
      return res.status(400).json({ error: 'Este profissional não atende um dos serviços.' });
    }
    res.json({ ok: true });
  } catch (error) {
    console.error('[ERROR] Falha ao atualizar durações do profissional:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

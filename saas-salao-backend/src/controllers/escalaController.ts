import { Request, Response } from 'express';
import { queryWithTenant } from '../config/db';
import { getProfissionalIdDoUsuario } from './agendamentoController';

// Exceções de escala (horas extras numa data). A jornada semanal fica em
// horarios_profissionais, intervalos e folgas em bloqueios_profissionais.
// :id pode ser 'me'; profissional só mexe nas próprias, gestor em todas,
// recepção só lê.
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

const resolverProfissional = async (req: Request, res: Response, escrita: boolean): Promise<number | null> => {
  const { papel, tenantId, id } = req.user!;
  if (req.params.id === 'me') {
    const proprio = await getProfissionalIdDoUsuario(tenantId, id);
    if (!proprio) {
      res.status(404).json({ error: 'Você não é profissional nesta unidade.' });
      return null;
    }
    return proprio;
  }
  const alvo = Number(req.params.id);
  if (papel === 'profissional') {
    if ((await getProfissionalIdDoUsuario(tenantId, id)) !== alvo) {
      res.status(403).json({ error: 'Você só altera a sua própria escala.' });
      return null;
    }
  } else if (escrita && papel !== 'gestor') {
    res.status(403).json({ error: 'Só a gestão altera a escala de outros profissionais.' });
    return null;
  }
  return alvo;
};

export const listExcecoes = async (req: Request, res: Response) => {
  const profissionalId = await resolverProfissional(req, res, false);
  if (!profissionalId) return;
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `SELECT id, to_char(data, 'YYYY-MM-DD') AS data, to_char(inicio, 'HH24:MI') AS inicio, to_char(fim, 'HH24:MI') AS fim, motivo
       FROM excecoes_horario WHERE profissional_id = $1 AND data >= current_date - 30 ORDER BY data`,
      [profissionalId]
    );
    res.json(r.rows);
  } catch (e) {
    console.error('[ERROR] Falha ao listar exceções:', e);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const salvarExcecao = async (req: Request, res: Response) => {
  const profissionalId = await resolverProfissional(req, res, true);
  if (!profissionalId) return;
  const { data, inicio, fim, motivo } = req.body ?? {};
  if (!DATA.test(String(data)) || !HORA.test(String(inicio)) || !HORA.test(String(fim)) || inicio >= fim) {
    return res.status(400).json({ error: 'Informe data (YYYY-MM-DD) e o horário extra (HH:MM, início antes do fim).' });
  }
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `INSERT INTO excecoes_horario (salao_id, profissional_id, data, inicio, fim, motivo) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (profissional_id, data) DO UPDATE SET inicio = EXCLUDED.inicio, fim = EXCLUDED.fim, motivo = EXCLUDED.motivo
       RETURNING id`,
      [req.user!.tenantId, profissionalId, data, inicio, fim, motivo ?? null]
    );
    res.status(201).json({ id: r.rows[0].id });
  } catch (e) {
    console.error('[ERROR] Falha ao salvar exceção:', e);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const removerExcecao = async (req: Request, res: Response) => {
  const profissionalId = await resolverProfissional(req, res, true);
  if (!profissionalId) return;
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `DELETE FROM excecoes_horario WHERE id = $1 AND profissional_id = $2 RETURNING id`,
      [req.params.excecaoId, profissionalId]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'Exceção não encontrada.' });
    res.status(204).end();
  } catch (e) {
    console.error('[ERROR] Falha ao remover exceção:', e);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

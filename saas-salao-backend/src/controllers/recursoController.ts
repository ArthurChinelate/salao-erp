import { Request, Response } from 'express';
import { queryWithTenant } from '../config/db';

const TIPOS = ['sala', 'lavatorio', 'cadeira', 'maca', 'outro'];
const shape = (r: any) => ({ id: r.id, nome: r.nome, tipo: r.tipo, ativo: r.ativo });

// Recursos físicos da unidade (salas, lavatórios, cadeiras, macas).
export const listRecursos = async (req: Request, res: Response) => {
  try {
    const r = await queryWithTenant(req.user!.tenantId, `SELECT * FROM recursos ORDER BY tipo, nome`);
    res.json(r.rows.map(shape));
  } catch (error) {
    console.error('[ERROR] Falha ao listar recursos:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// Ocupação dos recursos num dia (YYYY-MM-DD), para a grade da agenda.
export const ocupacaoRecursos = async (req: Request, res: Response) => {
  const data = String(req.query.data ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return res.status(400).json({ error: 'data deve ser YYYY-MM-DD.' });
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `SELECT a.id, a.recurso_id, a.inicio, a.fim, c.nome AS cliente_nome, s.nome_mostra AS servico_nome
       FROM agendamentos a JOIN clientes c ON c.id = a.cliente_id JOIN servicos s ON s.id = a.servico_id
       WHERE a.recurso_id IS NOT NULL AND a.status != 'cancelado'
         AND a.inicio < ($1::date + 1)::timestamp AND a.fim > $1::date::timestamp
       ORDER BY a.inicio`,
      [data]
    );
    res.json(
      r.rows.map((a) => ({
        agendamentoId: a.id,
        recursoId: a.recurso_id,
        inicio: a.inicio,
        fim: a.fim,
        clienteNome: a.cliente_nome,
        servicoNome: a.servico_nome,
      }))
    );
  } catch (error) {
    console.error('[ERROR] Falha ao ler ocupação de recursos:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const createRecurso = async (req: Request, res: Response) => {
  const nome = String(req.body?.nome ?? '').trim();
  const tipo = req.body?.tipo;
  if (!nome || !TIPOS.includes(tipo)) {
    return res.status(400).json({ error: `Informe nome e tipo (${TIPOS.join(', ')}).` });
  }
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `INSERT INTO recursos (salao_id, nome, tipo) VALUES ($1, $2, $3) RETURNING *`,
      [req.user!.tenantId, nome, tipo]
    );
    res.status(201).json(shape(r.rows[0]));
  } catch (error) {
    console.error('[ERROR] Falha ao criar recurso:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

export const updateRecurso = async (req: Request, res: Response) => {
  const { nome, tipo, ativo } = req.body ?? {};
  if (tipo !== undefined && !TIPOS.includes(tipo)) return res.status(400).json({ error: 'tipo inválido.' });
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE recursos SET nome = COALESCE($2, nome), tipo = COALESCE($3, tipo), ativo = COALESCE($4, ativo)
       WHERE id = $1 RETURNING *`,
      [req.params.id, nome ?? null, tipo ?? null, typeof ativo === 'boolean' ? ativo : null]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'Recurso não encontrado.' });
    res.json(shape(r.rows[0]));
  } catch (error) {
    console.error('[ERROR] Falha ao atualizar recurso:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

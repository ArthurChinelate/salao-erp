import { Request, Response } from 'express';
import { queryWithTenant } from '../config/db';

// GET /api/auditoria?entidade=&acao=&usuarioId=&de=&ate=&limite=
export const listAuditoria = async (req: Request, res: Response) => {
  const { entidade, acao, usuarioId, de, ate } = req.query as Record<string, string | undefined>;
  const limite = Math.min(Math.max(Number(req.query.limite) || 200, 1), 1000);
  try {
    const r = await queryWithTenant(
      req.user!.tenantId,
      `SELECT id, usuario_id, usuario_nome, perfil, acao, entidade, entidade_id, detalhes, ip, criado_em
       FROM auditoria_logs
       WHERE ($1::text IS NULL OR entidade = $1)
         AND ($2::text IS NULL OR acao = $2)
         AND ($3::int IS NULL OR usuario_id = $3)
         AND ($4::date IS NULL OR criado_em >= $4::date)
         AND ($5::date IS NULL OR criado_em < $5::date + 1)
       ORDER BY criado_em DESC, id DESC
       LIMIT $6`,
      [entidade || null, acao || null, usuarioId ? Number(usuarioId) : null, de || null, ate || null, limite]
    );
    res.json(
      r.rows.map((l) => ({
        id: Number(l.id),
        usuarioId: l.usuario_id,
        usuarioNome: l.usuario_nome,
        perfil: l.perfil,
        acao: l.acao,
        entidade: l.entidade,
        entidadeId: l.entidade_id,
        detalhes: l.detalhes,
        ip: l.ip,
        criadoEm: l.criado_em,
      }))
    );
  } catch (error) {
    console.error('[ERROR] Falha ao listar auditoria:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

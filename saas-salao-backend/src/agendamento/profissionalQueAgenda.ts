import { NextFunction, Request, Response } from 'express';
import { queryWithTenant } from '../config/db';

// A profissional may book agendamentos in their own agenda (and register
// the cliente for it) only when the gestor ticked "Pode criar agendamentos
// na própria agenda" for them in Equipe (profissionais.pode_agendar).
// Gestor and recepção always may. The profissional's own profissionais.id
// is left in res.locals.meuProfissionalId so the controller can pin the
// booking to them.
export const exigirGestaoOuProfissionalQueAgenda = async (req: Request, res: Response, next: NextFunction) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Acesso negado. Token não fornecido.' });
  }
  const { papel, tenantId, id } = req.user;
  if (papel === 'gestor' || papel === 'recepcao') return next();
  if (papel !== 'profissional') {
    return res.status(403).json({ error: 'Você não tem permissão para acessar este recurso.' });
  }
  try {
    const result = await queryWithTenant(
      tenantId,
      `SELECT id, pode_agendar FROM profissionais WHERE usuario_id = $1 AND ativo`,
      [id]
    );
    const profissional = result.rows[0];
    if (!profissional?.pode_agendar) {
      return res
        .status(403)
        .json({ error: 'A gestão ainda não liberou você para criar agendamentos na sua agenda.' });
    }
    res.locals.meuProfissionalId = profissional.id;
    next();
  } catch (error) {
    console.error('[ERROR] Falha ao verificar permissão de agendar:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

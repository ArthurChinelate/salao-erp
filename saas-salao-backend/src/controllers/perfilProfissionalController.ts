import { Request, Response } from 'express';
import { pool, queryWithTenant } from '../config/db';
import { resolverProfissional } from './horarioProfissionalController';
import { normalizarInstagram } from '../utils/instagram';

// A profissional's public profile (Instagram + bio) on the salão's página
// pública. Same access as their horários: the profissional edits their own,
// the gestor anyone's, recepção can read.

export const BIO_MAXIMA = 500;

// GET /api/profissionais/:id/perfil
export const getPerfilProfissional = async (req: Request, res: Response) => {
  try {
    const profissionalId = await resolverProfissional(req, res);
    if (profissionalId === null) return;
    const {
      rows: [p],
    } = await queryWithTenant(req.user!.tenantId, `SELECT instagram, bio FROM profissionais WHERE id = $1`, [profissionalId]);
    // Where their own page lives (Meu perfil's "Ver minha página").
    const {
      rows: [salao],
    } = await pool.query(`SELECT slug, pagina_publicada FROM saloes WHERE id = $1`, [req.user!.tenantId]);
    res.json({
      profissionalId,
      instagram: p.instagram,
      bio: p.bio,
      salaoSlug: salao?.slug ?? null,
      paginaPublicada: salao?.pagina_publicada === true,
    });
  } catch (error) {
    console.error('[ERROR] Falha ao buscar perfil do profissional:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// PUT /api/profissionais/:id/perfil  { instagram, bio } (empty = remove)
export const updatePerfilProfissional = async (req: Request, res: Response) => {
  const { instagram, bio } = (req.body ?? {}) as Record<string, unknown>;
  const handle = normalizarInstagram(instagram);
  if (handle === null) return res.status(400).json({ error: 'Instagram inválido.' });
  if (bio !== undefined && bio !== null && typeof bio !== 'string') {
    return res.status(400).json({ error: 'Bio inválida.' });
  }
  const bioLimpa = typeof bio === 'string' && bio.trim() ? bio.trim() : null;
  if (bioLimpa && bioLimpa.length > BIO_MAXIMA) {
    return res.status(400).json({ error: `A bio deve ter no máximo ${BIO_MAXIMA} caracteres.` });
  }

  try {
    const profissionalId = await resolverProfissional(req, res);
    if (profissionalId === null) return;
    const {
      rows: [p],
    } = await queryWithTenant(
      req.user!.tenantId,
      `UPDATE profissionais SET instagram = $1, bio = $2 WHERE id = $3 RETURNING instagram, bio`,
      [handle || null, bioLimpa, profissionalId]
    );
    res.json({ profissionalId, instagram: p.instagram, bio: p.bio });
  } catch (error) {
    console.error('[ERROR] Falha ao salvar perfil do profissional:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

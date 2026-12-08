import { Router } from 'express';
import { listProfissionais } from '../controllers/profissionalController';
import {
  getHorariosProfissional,
  updateHorariosProfissional,
  resetHorariosProfissional,
} from '../controllers/horarioProfissionalController';
import { listBloqueios, createBloqueio, updateBloqueio, deleteBloqueio } from '../controllers/bloqueioController';
import { getDuracoesProfissional, updateDuracoesProfissional } from '../controllers/duracaoProfissionalController';
import { getPerfilProfissional, updatePerfilProfissional } from '../controllers/perfilProfissionalController';
import { authenticateToken, requireRole } from '../middlewares/authMiddleware';

const router = Router();

router.use(authenticateToken);
router.get('/', listProfissionais);

// :id is a profissionais.id or "me". A profissional may only read/edit
// their own schedule (checked in the controller); recepção can read.
router.get('/:id/horarios', getHorariosProfissional);
router.put('/:id/horarios', requireRole('gestor', 'profissional'), updateHorariosProfissional);
router.delete('/:id/horarios', requireRole('gestor', 'profissional'), resetHorariosProfissional);

// Horários fechados (lunch every terça, an afternoon off): same rule as
// the horários — a profissional only their own, gestor anyone, recepção reads.
router.get('/:id/bloqueios', listBloqueios);
router.post('/:id/bloqueios', requireRole('gestor', 'profissional'), createBloqueio);
router.put('/:id/bloqueios/:bloqueioId', requireRole('gestor', 'profissional'), updateBloqueio);
router.delete('/:id/bloqueios/:bloqueioId', requireRole('gestor', 'profissional'), deleteBloqueio);

// Their own time per serviço. A profissional edits only when the gestor
// allowed it (pode_editar_duracoes, checked in the controller).
router.get('/:id/duracoes', getDuracoesProfissional);
router.put('/:id/duracoes', requireRole('gestor', 'profissional'), updateDuracoesProfissional);

// Their public profile (Instagram + bio on the página pública): a
// profissional edits their own, gestor anyone's, recepção reads.
router.get('/:id/perfil', getPerfilProfissional);
router.put('/:id/perfil', requireRole('gestor', 'profissional'), updatePerfilProfissional);

export default router;

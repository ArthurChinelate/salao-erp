import { Router } from 'express';
import { listExcecoes, salvarExcecao, removerExcecao } from '../controllers/escalaController';
import { authenticateToken, requireRole } from '../middlewares/authMiddleware';

const router = Router();
router.use(authenticateToken, requireRole('gestor', 'recepcao', 'profissional'));
router.get('/:id/excecoes', listExcecoes);
router.post('/:id/excecoes', salvarExcecao);
router.delete('/:id/excecoes/:excecaoId', removerExcecao);
export default router;

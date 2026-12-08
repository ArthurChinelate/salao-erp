import { Router } from 'express';
import { listConversas, getConversa, assumirConversa, resolverConversa, devolverAoBot } from '../controllers/conversaController';
import { authenticateToken, requireRole } from '../middlewares/authMiddleware';

const router = Router();

router.use(authenticateToken);
router.use(requireRole('gestor', 'recepcao'));

router.get('/', listConversas);
router.get('/:id', getConversa);
router.put('/:id/assumir', assumirConversa);
router.put('/:id/resolver', resolverConversa);
router.put('/:id/devolver-bot', devolverAoBot);

export default router;

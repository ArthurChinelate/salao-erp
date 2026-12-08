import { Router } from 'express';
import { listRecursos, ocupacaoRecursos, createRecurso, updateRecurso } from '../controllers/recursoController';
import { authenticateToken, requireRole } from '../middlewares/authMiddleware';

const router = Router();
router.use(authenticateToken, requireRole('gestor', 'recepcao', 'profissional'));
router.get('/', listRecursos);
router.get('/ocupacao', ocupacaoRecursos);
router.post('/', requireRole('gestor'), createRecurso);
router.put('/:id', requireRole('gestor'), updateRecurso);
export default router;

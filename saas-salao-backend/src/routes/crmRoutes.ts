import { Router } from 'express';
import { getVencidos, registrarContato } from '../controllers/crmController';
import { authenticateToken, requireRole } from '../middlewares/authMiddleware';

const router = Router();

router.use(authenticateToken);
router.use(requireRole('gestor', 'recepcao'));

router.get('/vencidos', getVencidos);
router.post('/vencidos/:clienteId/contato', registrarContato);

export default router;

import { Router } from 'express';
import { reportarAtraso, resolverAlerta } from '../controllers/alertaController';
import { authenticateToken, requireRole } from '../middlewares/authMiddleware';

const router = Router();

router.use(authenticateToken);

router.post('/atrasos', reportarAtraso);
router.put('/:id/resolver', requireRole('gestor', 'recepcao'), resolverAlerta);

export default router;

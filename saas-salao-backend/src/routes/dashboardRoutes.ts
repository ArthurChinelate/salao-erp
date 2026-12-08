import { Router } from 'express';
import { getDashboard } from '../controllers/dashboardController';
import { authenticateToken, requireRole } from '../middlewares/authMiddleware';

const router = Router();

router.use(authenticateToken);
router.get('/', requireRole('gestor', 'recepcao'), getDashboard);

export default router;

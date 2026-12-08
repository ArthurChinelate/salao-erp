import { Router } from 'express';
import { listHorarios, updateHorarios } from '../controllers/horarioController';
import { authenticateToken, requireRole } from '../middlewares/authMiddleware';

const router = Router();

router.use(authenticateToken);

router.get('/', listHorarios);
router.put('/', requireRole('gestor'), updateHorarios);

export default router;

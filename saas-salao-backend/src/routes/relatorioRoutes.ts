import { Router } from 'express';
import { getRelatorios, getRelatorioProfissional } from '../controllers/relatorioController';
import { authenticateToken, requireRole } from '../middlewares/authMiddleware';

const router = Router();

router.use(authenticateToken);
// Gestão only: faturamento, comissões e desempenho de cada profissional.
router.get('/', requireRole('gestor'), getRelatorios);
router.get('/profissionais/:id', requireRole('gestor'), getRelatorioProfissional);

export default router;

import { Router } from 'express';
import { getSalao, updateSalao, updatePaginaPublica, updatePromocao } from '../controllers/salaoController';
import { authenticateToken, requireRole } from '../middlewares/authMiddleware';

const router = Router();

router.use(authenticateToken);

router.get('/', getSalao);
router.put('/', requireRole('gestor'), updateSalao);
router.put('/pagina-publica', requireRole('gestor'), updatePaginaPublica);
router.put('/promocao', requireRole('gestor'), updatePromocao);

export default router;

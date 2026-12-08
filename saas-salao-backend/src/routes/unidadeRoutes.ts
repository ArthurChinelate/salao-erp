import { Router } from 'express';
import { listUnidades, trocarUnidade, criarUnidade, definirAcessoUnidade } from '../controllers/unidadeController';
import { authenticateToken, requirePermissao } from '../middlewares/authMiddleware';

const router = Router();
router.use(authenticateToken);
router.get('/', listUnidades);
router.post('/trocar', trocarUnidade);
router.post('/', requirePermissao('unidades.gerenciar'), criarUnidade);
router.put('/:id/acessos', requirePermissao('unidades.gerenciar'), definirAcessoUnidade);
export default router;

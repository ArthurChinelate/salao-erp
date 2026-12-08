import { Router } from 'express';
import {
  listProdutos,
  createProduto,
  updateProduto,
  deactivateProduto,
  listMovimentacoes,
  createMovimentacao,
} from '../controllers/estoqueController';
import { authenticateToken, requireRole } from '../middlewares/authMiddleware';

const router = Router();

router.use(authenticateToken);

router.get('/', listProdutos);
router.post('/', requireRole('gestor', 'recepcao'), createProduto);
router.get('/movimentacoes', requireRole('gestor', 'recepcao'), listMovimentacoes);
router.put('/:id', requireRole('gestor', 'recepcao'), updateProduto);
router.delete('/:id', requireRole('gestor', 'recepcao'), deactivateProduto);
router.post('/:id/movimentacoes', requireRole('gestor', 'recepcao'), createMovimentacao);

export default router;

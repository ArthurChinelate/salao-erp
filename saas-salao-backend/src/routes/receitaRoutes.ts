import { Router } from 'express';
import {
  getReceita,
  marcarComissoesPagas,
  listComissoes,
  editarComissao,
  excluirComissao,
} from '../controllers/receitaController';
import { authenticateToken, requireRole, requirePermissao } from '../middlewares/authMiddleware';

const router = Router();

router.use(authenticateToken);

router.get('/', getReceita);
router.get('/comissoes/profissional/:profissionalId', requireRole('gestor', 'recepcao'), listComissoes);
router.put('/comissoes/:profissionalId/pagar', requireRole('gestor'), requirePermissao('comissao.editar'), marcarComissoesPagas);
router.patch('/comissoes/:id', requireRole('gestor'), requirePermissao('comissao.editar'), editarComissao);
router.delete('/comissoes/:id', requireRole('gestor'), requirePermissao('comissao.editar'), excluirComissao);

export default router;

import { Router } from 'express';
import {
  listComandas,
  getComanda,
  createComanda,
  addItemComanda,
  setValorItemComanda,
  removeItemComanda,
  setDescontoComanda,
  setDescontoItemComanda,
  setPacoteItemComanda,
  fecharComanda,
  deleteComanda,
  reabrirComanda,
  addProdutoComanda,
  removeProdutoComanda,
} from '../controllers/comandaController';
import { authenticateToken, requireRole, requirePermissao } from '../middlewares/authMiddleware';

const router = Router();

router.use(authenticateToken);
router.use(requireRole('gestor', 'recepcao'));

router.get('/', listComandas);
router.get('/:id', getComanda);
router.post('/', createComanda);
router.post('/:id/itens', addItemComanda);
router.patch('/:id/itens/:itemId/valor', setValorItemComanda);
router.delete('/:id/itens/:itemId', removeItemComanda);
router.put('/:id/desconto', setDescontoComanda);
router.put('/:id/itens/:itemId/desconto', setDescontoItemComanda);
router.put('/:id/itens/:itemId/pacote', setPacoteItemComanda);
router.post('/:id/produtos', addProdutoComanda);
router.delete('/:id/produtos/:produtoVendaId', removeProdutoComanda);
router.post('/:id/fechar', fecharComanda);
// Corrigir fechamentos (reabrir, excluir) é da gestão; a recepção fecha.
router.post('/:id/reabrir', requireRole('gestor'), requirePermissao('cancelamento'), reabrirComanda);
router.delete('/:id', requireRole('gestor'), requirePermissao('cancelamento'), deleteComanda);

export default router;

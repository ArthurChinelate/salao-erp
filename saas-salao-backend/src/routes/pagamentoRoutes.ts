import { Router } from 'express';
import { listPagamentos, validarPagamento, editarPagamento, excluirPagamento } from '../controllers/pagamentoController';
import { authenticateToken, requireRole, requirePermissao } from '../middlewares/authMiddleware';

const router = Router();

router.use(authenticateToken);
router.use(requireRole('gestor', 'recepcao'));

router.get('/', listPagamentos);
router.put('/:id/validar', validarPagamento);
// Corrigir ou apagar um registro é da gestão; a recepção registra e valida.
router.patch('/:id', requireRole('gestor'), requirePermissao('cancelamento'), editarPagamento);
router.delete('/:id', requireRole('gestor'), requirePermissao('cancelamento'), excluirPagamento);

export default router;

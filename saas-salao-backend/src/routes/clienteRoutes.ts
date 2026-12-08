import { Router } from 'express';
import {
  listClientes,
  getCliente,
  listPacotesCliente,
  createCliente,
  updateCliente,
  getContaCliente,
  salvarContaCliente,
  removerContaCliente,
  excluirDadosCliente,
} from '../controllers/clienteController';
import { authenticateToken, requireRole } from '../middlewares/authMiddleware';
import { exigirGestaoOuProfissionalQueAgenda } from '../agendamento/profissionalQueAgenda';

const router = Router();

router.use(authenticateToken);

router.get('/', listClientes);
router.get('/:id', getCliente);
router.get('/:id/pacotes', listPacotesCliente);
// A profissional allowed to book in their own agenda can register a new
// cliente for that booking (but not edit existing ones).
router.post('/', exigirGestaoOuProfissionalQueAgenda, createCliente);
router.put('/:id', requireRole('gestor', 'recepcao'), updateCliente);
// Client accounts (login on the public page) and LGPD deletion.
router.get('/:id/conta', requireRole('gestor', 'recepcao'), getContaCliente);
router.put('/:id/conta', requireRole('gestor', 'recepcao'), salvarContaCliente);
router.delete('/:id/conta', requireRole('gestor', 'recepcao'), removerContaCliente);
router.post('/:id/excluir-dados', requireRole('gestor', 'recepcao'), excluirDadosCliente);

export default router;

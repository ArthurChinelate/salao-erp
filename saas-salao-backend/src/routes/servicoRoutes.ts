import { Router } from 'express';
import {
  listServicos,
  listProfissionaisDoServico,
  listProdutosDoServico,
  createServico,
  updateServico,
  setProfissionaisDoServico,
  setProdutosDoServico,
  removeServico,
  setOperacaoServico,
} from '../controllers/servicoController';
import { authenticateToken, requireRole } from '../middlewares/authMiddleware';

const router = Router();

router.use(authenticateToken);

// Reading the catálogo is open to every staff papel (the recepção sees the
// Serviços page read-only); only the gestor creates, edits or removes.
const gestor = requireRole('gestor');

router.get('/', listServicos);
router.get('/:id/profissionais', listProfissionaisDoServico);
router.get('/:id/produtos', listProdutosDoServico);
router.post('/', gestor, createServico);
router.put('/:id', gestor, updateServico);
router.put('/:id/profissionais', gestor, setProfissionaisDoServico);
router.put('/:id/produtos', gestor, setProdutosDoServico);
router.delete('/:id', gestor, removeServico);
router.put('/:id/operacao', gestor, setOperacaoServico);

export default router;

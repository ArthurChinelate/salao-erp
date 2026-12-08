import { Router } from 'express';
import {
  listAgendamentos,
  getAgendamento,
  getDisponibilidade,
  getResumoHoje,
  createAgendamento,
  updateAgendamento,
  cancelAgendamento,
  excluirAgendamento,
} from '../controllers/agendamentoController';
import { authenticateToken, requireRole } from '../middlewares/authMiddleware';
import { exigirGestaoOuProfissionalQueAgenda } from '../agendamento/profissionalQueAgenda';

const router = Router();

router.use(authenticateToken);

router.get('/disponibilidade', getDisponibilidade);
router.get('/resumo-hoje', getResumoHoje);
router.get('/', listAgendamentos);
router.get('/:id', getAgendamento);
// A profissional too, in their own agenda only, when the gestor allowed it.
router.post('/', exigirGestaoOuProfissionalQueAgenda, createAgendamento);
router.put('/:id', requireRole('gestor', 'recepcao'), updateAgendamento);
router.delete('/:id', requireRole('gestor', 'recepcao'), cancelAgendamento);
// Excluir de vez um atendimento concluído é da gestão (DELETE /:id só cancela).
router.post('/:id/excluir', requireRole('gestor'), excluirAgendamento);

export default router;

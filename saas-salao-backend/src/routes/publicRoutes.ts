import { Router } from 'express';
import {
  atualizarMinhaConta,
  autenticarCliente,
  cadastrarConta,
  criarAgendamentoOnline,
  entrarNaConta,
  getAgendaPublica,
  getHorariosAgendamento,
  getMinhaConta,
  getOpcoesAgendamento,
  getPaginaPublica,
  solicitarExclusao,
} from '../controllers/publicController';

// No authenticateToken: these routes are open to anyone with the link.
// The client's own account routes (and booking) use autenticarCliente,
// a client-account token for this same salão — never a staff login.
import { confirmarPublico, getRespostaPublica, responderNpsPublico } from '../controllers/reguaController';

const router = Router();

router.get('/saloes/:slug', getPaginaPublica);
router.get('/saloes/:slug/agendamento', getOpcoesAgendamento);
router.get('/saloes/:slug/agendamento/horarios', getHorariosAgendamento);
router.get('/saloes/:slug/agenda', getAgendaPublica);
router.post('/saloes/:slug/agendamentos', autenticarCliente, criarAgendamentoOnline);

router.post('/saloes/:slug/conta', cadastrarConta);
router.post('/saloes/:slug/conta/login', entrarNaConta);
router.get('/saloes/:slug/conta', autenticarCliente, getMinhaConta);
router.put('/saloes/:slug/conta', autenticarCliente, atualizarMinhaConta);
router.post('/saloes/:slug/conta/exclusao', autenticarCliente, solicitarExclusao);

// Links da régua de WhatsApp: confirmação em um clique e NPS.
router.get('/r/:token', getRespostaPublica);
router.post('/r/:token/confirmar', confirmarPublico);
router.post('/r/:token/nps', responderNpsPublico);

export default router;

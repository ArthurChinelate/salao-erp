import { Router } from 'express';
import * as f from '../controllers/financeiroController';
import { authenticateToken, requirePermissao, requireRole, requireRoleOuPermissao } from '../middlewares/authMiddleware';

const router = Router();
router.use(authenticateToken);

// Leitura: quem vê faturamento (dono, gerente, contador).
const ler = requireRoleOuPermissao([], 'faturamento.ver');
const editar = requirePermissao('financeiro.editar');

router.get('/taxas', ler, f.listTaxas);
router.put('/taxas', editar, f.setTaxas);
router.get('/regras-comissao', ler, f.listRegrasComissao);
router.post('/regras-comissao', requirePermissao('comissao.editar'), f.createRegraComissao);
router.delete('/regras-comissao/:id', requirePermissao('comissao.editar'), f.deleteRegraComissao);
router.get('/contas-receber', ler, f.listContasReceber);
router.post('/contas-receber', editar, f.createContaReceber);
router.put('/contas-receber/:id/receber', editar, f.receberConta);
router.post('/contas-receber/:id/antecipar', editar, f.anteciparConta);
router.get('/contas-pagar', ler, f.listContasPagar);
router.post('/contas-pagar', editar, f.createContaPagar);
router.put('/contas-pagar/:id/pagar', editar, f.pagarConta);
router.put('/contas-pagar/:id/cancelar', editar, f.cancelarContaPagar);
router.get('/fluxo-caixa', ler, f.getFluxoCaixa);
router.get('/dre', ler, f.getDre);
router.get('/config', ler, f.getConfigFinanceira);
router.put('/config', editar, f.setConfigFinanceira);
router.put('/split/recebedores/:profissionalId', editar, f.setRecebedorSplit);
router.get('/split', ler, f.listSplits);
router.put('/gorjetas/:profissionalId/pagar', requirePermissao('comissao.editar'), f.pagarGorjetas);

router.get('/carteira/:clienteId', requireRole('gestor', 'recepcao'), f.getCarteira);
router.post('/carteira/expirar', editar, f.expirarCashback);

export default router;

import { Router } from 'express';
import * as a from '../controllers/assinaturaController';
import { authenticateToken, requireRole } from '../middlewares/authMiddleware';

const router = Router();
router.use(authenticateToken, requireRole('gestor', 'recepcao'));
router.get('/planos', a.listPlanos);
router.post('/planos', requireRole('gestor'), a.createPlano);
router.put('/planos/:id', requireRole('gestor'), a.updatePlano);
router.get('/', a.listAssinaturas);
router.post('/', a.assinar);
router.delete('/:id', a.cancelarAssinatura);
router.get('/:id/cobrancas', a.listCobrancas);
router.put('/cobrancas/:cobrancaId/pagar', a.pagarCobranca);
router.post('/processar', requireRole('gestor'), a.processar);
router.put('/comandas/:id/itens/:itemId', a.usarAssinaturaNoItem);
export default router;

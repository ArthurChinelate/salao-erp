import { Router } from 'express';
import * as p from '../controllers/portalController';
import { authenticateToken } from '../middlewares/authMiddleware';

const router = Router();
router.get('/push/chave', p.chavePush);
router.use(authenticateToken);
router.post('/push/inscricoes', p.inscreverPush);
router.get('/notificacoes', p.listNotificacoes);
router.put('/notificacoes/lidas', p.marcarLidas);
router.get('/agenda', p.minhaAgenda);
router.put('/itens/:itemId/produtos', p.lancarProdutosGastos);
router.get('/extrato', p.meuExtrato);
export default router;

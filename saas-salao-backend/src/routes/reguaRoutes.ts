import { Router } from 'express';
import * as r from '../controllers/reguaController';
import { authenticateToken, requireRole } from '../middlewares/authMiddleware';

const router = Router();
router.use(authenticateToken, requireRole('gestor', 'recepcao'));
router.get('/config', r.getConfigRegua);
router.put('/config', requireRole('gestor'), r.setConfigRegua);
router.get('/envios', r.listEnvios);
router.post('/envios/:id/enviado', r.marcarEnviado);
router.post('/processar', r.processarRegua);
router.get('/nps', r.getNps);
router.put('/clientes/:clienteId/mensagens', r.setAceitaMensagens);
export default router;

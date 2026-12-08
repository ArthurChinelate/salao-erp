import { Router } from 'express';
import { listAuditoria } from '../controllers/auditoriaController';
import { authenticateToken, requirePermissao } from '../middlewares/authMiddleware';

const router = Router();
router.use(authenticateToken);
router.get('/', requirePermissao('auditoria.ver'), listAuditoria);
export default router;

import { Router } from 'express';
import { login, me, alterarMinhaSenha } from '../controllers/authController';
import { authenticateToken } from '../middlewares/authMiddleware';

const router = Router();

router.post('/login', login);
router.get('/me', authenticateToken, me);
router.put('/senha', authenticateToken, alterarMinhaSenha);

export default router;

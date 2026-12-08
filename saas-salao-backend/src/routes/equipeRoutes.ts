import { Router } from 'express';
import { listEquipe, createMembro, updateMembro, redefinirSenha, removerProfissional } from '../controllers/equipeController';
import { authenticateToken, requireRole } from '../middlewares/authMiddleware';

const router = Router();

router.use(authenticateToken, requireRole('gestor'));

router.get('/', listEquipe);
router.post('/', createMembro);
router.put('/:id', updateMembro);
router.put('/:id/redefinir-senha', redefinirSenha);
router.delete('/:id', removerProfissional);

export default router;

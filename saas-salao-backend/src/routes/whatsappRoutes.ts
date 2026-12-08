import { Router } from 'express';
import { getWhatsapp, simularMensagem, updateWhatsapp } from '../controllers/whatsappController';
import { authenticateToken, requireRole } from '../middlewares/authMiddleware';

const router = Router();

router.use(authenticateToken);
router.use(requireRole('gestor', 'recepcao'));

router.get('/', getWhatsapp);
// Gestor-only, like the rest of Configurações.
router.put('/', requireRole('gestor'), updateWhatsapp);
// "Testar o bot" in Configurações: runs the real dialog without Meta.
router.post('/simular', requireRole('gestor'), simularMensagem);

export default router;

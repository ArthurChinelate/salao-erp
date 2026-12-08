import { Router } from 'express';
import { receberWebhook, verificarWebhook } from '../controllers/whatsappWebhookController';

// Unauthenticated on purpose: called by Meta, not by a logged-in user.
// The POST is authenticated by its X-Hub-Signature-256 instead.
const router = Router();

router.get('/whatsapp', verificarWebhook);
router.post('/whatsapp', receberWebhook);

export default router;

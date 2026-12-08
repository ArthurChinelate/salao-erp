import { Router } from 'express';
import {
  getConfigFiscal,
  updateConfigFiscal,
  uploadCertificado,
  removerCertificado,
  testarAssinatura,
} from '../controllers/fiscalController';
import {
  emitirNfseComanda,
  listarNotas,
  baixarXmlNota,
  baixarPdfNota,
  dadosImpressaoNota,
  reenviarNota,
  cancelarNota,
  listarServicosFiscais,
  atualizarServicoFiscal,
  atualizarCategoriaFiscal,
  listarParceiros,
  atualizarParceiro,
} from '../controllers/nfseController';
import { authenticateToken, requireRole } from '../middlewares/authMiddleware';

const router = Router();
router.use(authenticateToken);

const gestor = requireRole('gestor');
const balcao = requireRole('gestor', 'recepcao');

// Dados fiscais, certificado A1, códigos dos serviços e parceiros: só gestão.
router.get('/config', gestor, getConfigFiscal);
router.put('/config', gestor, updateConfigFiscal);
router.post('/certificado', gestor, uploadCertificado);
router.delete('/certificado', gestor, removerCertificado);
router.post('/teste-assinatura', gestor, testarAssinatura);
router.get('/servicos', gestor, listarServicosFiscais);
router.put('/servicos/categoria', gestor, atualizarCategoriaFiscal);
router.put('/servicos/:id', gestor, atualizarServicoFiscal);
router.get('/parceiros', gestor, listarParceiros);
router.put('/parceiros/:id', gestor, atualizarParceiro);

// Emitir e acompanhar notas: o balcão (quem fecha a comanda) também.
router.post('/comandas/:id/nfse', balcao, emitirNfseComanda);
router.get('/notas', balcao, listarNotas);
router.get('/notas/:id/xml', balcao, baixarXmlNota);
router.get('/notas/:id/pdf', balcao, baixarPdfNota);
router.get('/notas/:id/impressao', balcao, dadosImpressaoNota);
// Reenviar e cancelar mexem com nota já transmitida: só gestão.
router.post('/notas/:id/reenviar', gestor, reenviarNota);
router.post('/notas/:id/cancelar', gestor, cancelarNota);

export default router;

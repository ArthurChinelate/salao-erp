import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { pool } from './config/db';
import authRoutes from './routes/authRoutes';
import servicoRoutes from './routes/servicoRoutes';
import clienteRoutes from './routes/clienteRoutes';
import agendamentoRoutes from './routes/agendamentoRoutes';
import comandaRoutes from './routes/comandaRoutes';
import pagamentoRoutes from './routes/pagamentoRoutes';
import dashboardRoutes from './routes/dashboardRoutes';
import profissionalRoutes from './routes/profissionalRoutes';
import conversaRoutes from './routes/conversaRoutes';
import horarioRoutes from './routes/horarioRoutes';
import salaoRoutes from './routes/salaoRoutes';
import receitaRoutes from './routes/receitaRoutes';
import equipeRoutes from './routes/equipeRoutes';
import estoqueRoutes from './routes/estoqueRoutes';
import crmRoutes from './routes/crmRoutes';
import whatsappRoutes from './routes/whatsappRoutes';
import alertaRoutes from './routes/alertaRoutes';
import publicRoutes from './routes/publicRoutes';
import webhookRoutes from './routes/webhookRoutes';
import fiscalRoutes from './routes/fiscalRoutes';
import relatorioRoutes from './routes/relatorioRoutes';
import unidadeRoutes from './routes/unidadeRoutes';
import auditoriaRoutes from './routes/auditoriaRoutes';
import recursoRoutes from './routes/recursoRoutes';
import financeiroRoutes from './routes/financeiroRoutes';
import assinaturaRoutes from './routes/assinaturaRoutes';
import escalaRoutes from './routes/escalaRoutes';
import portalRoutes from './routes/portalRoutes';
import estoqueErpRoutes from './routes/estoqueErpRoutes';
import prontuarioRoutes from './routes/prontuarioRoutes';
import reguaRoutes from './routes/reguaRoutes';

dotenv.config();

declare global {
  namespace Express {
    interface Request {
      // Exact bytes of a JSON body, for checking the WhatsApp webhook's
      // HMAC signature (re-serializing req.body wouldn't match it).
      rawBody?: Buffer;
    }
  }
}

export const app = express();

// Middlewares Globais
app.use(cors());
// Default 100kb is too small for the base64 logo data URI (módulo 1's
// white-label branding) sent by PUT /api/salao.
app.use(
  express.json({
    limit: '3mb',
    verify: (req, _res, buf) => {
      (req as express.Request).rawBody = buf;
    },
  })
);

// Health check do Render: o processo está de pé e o banco responde.
app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});

// Registro de Rotas
app.use('/api/auth', authRoutes);
app.use('/api/servicos', servicoRoutes);
app.use('/api/clientes', clienteRoutes);
app.use('/api/agendamentos', agendamentoRoutes);
app.use('/api/comandas', comandaRoutes);
app.use('/api/pagamentos', pagamentoRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/profissionais', profissionalRoutes);
app.use('/api/conversas', conversaRoutes);
app.use('/api/horarios', horarioRoutes);
app.use('/api/salao', salaoRoutes);
app.use('/api/receita', receitaRoutes);
app.use('/api/equipe', equipeRoutes);
app.use('/api/estoque', estoqueRoutes);
app.use('/api/crm', crmRoutes);
app.use('/api/whatsapp', whatsappRoutes);
app.use('/api/alertas', alertaRoutes);
app.use('/api/relatorios', relatorioRoutes);
app.use('/api/public', publicRoutes);
app.use('/api/webhooks', webhookRoutes);
app.use('/api/fiscal', fiscalRoutes);
app.use('/api/unidades', unidadeRoutes);
app.use('/api/auditoria', auditoriaRoutes);
app.use('/api/recursos', recursoRoutes);
app.use('/api/erp/financeiro', financeiroRoutes);
app.use('/api/assinaturas', assinaturaRoutes);
app.use('/api/escalas', escalaRoutes);
app.use('/api/portal', portalRoutes);
app.use('/api/erp/estoque', estoqueErpRoutes);
app.use('/api/prontuario', prontuarioRoutes);
app.use('/api/crm/regua', reguaRoutes);

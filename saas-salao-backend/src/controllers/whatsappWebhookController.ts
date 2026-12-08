import { Request, Response } from 'express';
import { pool, queryWithTenant } from '../config/db';
import { processarMensagem } from '../bot/botAgendamento';
import { assinaturaValida, enviarTexto, extrairMensagens } from '../bot/whatsappCloud';

// Public webhook for the WhatsApp Business Cloud API (Meta). One Meta app
// serves every salão: WHATSAPP_VERIFY_TOKEN and WHATSAPP_APP_SECRET are
// app-wide, while each salão's own number is found by the phone_number_id
// Meta sends with every message (saloes.whatsapp_phone_number_id).

// GET: Meta's one-time subscription handshake when the webhook URL is
// registered in the app dashboard.
export const verificarWebhook = (req: Request, res: Response) => {
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
  if (verifyToken && req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === verifyToken) {
    return res.status(200).send(String(req.query['hub.challenge'] ?? ''));
  }
  res.sendStatus(403);
};

// POST: inbound messages. Unsigned or wrongly signed requests are refused
// outright: this endpoint creates clientes and agendamentos, so it must
// only ever act on what Meta actually delivered.
export const receberWebhook = async (req: Request, res: Response) => {
  const appSecret = process.env.WHATSAPP_APP_SECRET;
  if (!appSecret) {
    console.error('[whatsapp] WHATSAPP_APP_SECRET não configurado; webhook recusado.');
    return res.sendStatus(503);
  }
  if (!assinaturaValida(req.rawBody, req.get('x-hub-signature-256'), appSecret)) {
    return res.sendStatus(401);
  }

  for (const mensagem of extrairMensagens(req.body)) {
    try {
      const {
        rows: [salao],
      } = await pool.query(`SELECT id FROM saloes WHERE whatsapp_phone_number_id = $1`, [mensagem.phoneNumberId]);
      if (!salao) {
        console.warn(`[whatsapp] phone_number_id ${mensagem.phoneNumberId} não pertence a nenhum salão.`);
        continue;
      }
      const instancia = (
        await queryWithTenant(salao.id, `SELECT access_token, bot_ativo FROM whatsapp_instancias LIMIT 1`)
      ).rows[0];

      const { respostas } = await processarMensagem(
        salao.id,
        { telefone: mensagem.waId, nome: mensagem.nome, texto: mensagem.texto, waMessageId: mensagem.waMessageId },
        { botAtivo: instancia?.bot_ativo ?? false }
      );

      const remetente = {
        phoneNumberId: mensagem.phoneNumberId,
        accessToken: instancia?.access_token ?? process.env.WHATSAPP_ACCESS_TOKEN ?? null,
      };
      for (const texto of respostas) {
        await enviarTexto(remetente, mensagem.waId, texto);
      }
    } catch (error) {
      // Still answer 200 below: a non-2xx makes Meta redeliver the whole
      // batch, and the messages already handled are deduplicated anyway.
      console.error('[ERROR] Falha ao processar mensagem do WhatsApp:', error);
    }
  }

  res.sendStatus(200);
};

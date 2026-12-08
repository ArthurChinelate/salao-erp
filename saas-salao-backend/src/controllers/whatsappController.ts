import { Request, Response } from 'express';
import { queryWithTenant, withTenantTransaction } from '../config/db';
import { processarMensagem } from '../bot/botAgendamento';

// Módulo 5 "Saúde do bot" → "Configurar". The gestor records the number
// and whether it's connected (atualizado_em tells viewers how fresh that
// status is), and connects the salão to the WhatsApp Business Cloud API:
// Meta's phone_number_id routes webhook messages to this salão, and the
// access token lets the bot reply. The token is write-only: it never
// leaves the server, the UI only learns whether one is set.
const SELECT_INSTANCIA = `
  SELECT wi.telefone, wi.status, wi.atualizado_em, wi.bot_ativo, wi.access_token IS NOT NULL AS token_configurado,
         s.whatsapp_phone_number_id
  FROM saloes s
  LEFT JOIN whatsapp_instancias wi ON wi.salao_id = s.id
  WHERE s.id = $1`;

const shape = (row: any) => ({
  telefone: row?.telefone ?? null,
  conectado: row?.status === 'conectado',
  atualizadoEm: row?.atualizado_em ?? null,
  botAtivo: row?.bot_ativo ?? false,
  phoneNumberId: row?.whatsapp_phone_number_id ?? null,
  tokenConfigurado: row?.token_configurado ?? false,
});

export const getWhatsapp = async (req: Request, res: Response) => {
  try {
    const result = await queryWithTenant(req.user!.tenantId, SELECT_INSTANCIA, [req.user!.tenantId]);
    res.json(shape(result.rows[0]));
  } catch (error) {
    console.error('[ERROR] Falha ao buscar instância do WhatsApp:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

const textoOuNull = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

export const updateWhatsapp = async (req: Request, res: Response) => {
  const { telefone, conectado, botAtivo, phoneNumberId, accessToken } = req.body as {
    telefone?: string | null;
    conectado?: unknown;
    botAtivo?: unknown;
    phoneNumberId?: string | null;
    accessToken?: string | null;
  };

  if (typeof conectado !== 'boolean') {
    return res.status(400).json({ error: 'conectado deve ser true ou false.' });
  }
  if (botAtivo !== undefined && typeof botAtivo !== 'boolean') {
    return res.status(400).json({ error: 'botAtivo deve ser true ou false.' });
  }
  const telefoneLimpo = textoOuNull(telefone);
  if (conectado && !telefoneLimpo) {
    return res.status(400).json({ error: 'Informe o número do WhatsApp conectado.' });
  }
  const phoneNumberIdLimpo = textoOuNull(phoneNumberId);
  if (phoneNumberIdLimpo && !/^\d+$/.test(phoneNumberIdLimpo)) {
    return res.status(400).json({ error: 'O Phone number ID da Meta tem apenas números.' });
  }

  const tenantId = req.user!.tenantId;
  try {
    await withTenantTransaction(tenantId, async (client) => {
      // botAtivo / accessToken left out of the body = keep the current
      // value; accessToken '' or null = remove it.
      await client.query(
        `INSERT INTO whatsapp_instancias (salao_id, telefone, status, bot_ativo, access_token, atualizado_em)
         VALUES ($1, $2, $3, COALESCE($4, false), $6, now())
         ON CONFLICT (salao_id) DO UPDATE
           SET telefone = EXCLUDED.telefone, status = EXCLUDED.status,
               bot_ativo = COALESCE($4, whatsapp_instancias.bot_ativo),
               access_token = CASE WHEN $5 THEN EXCLUDED.access_token ELSE whatsapp_instancias.access_token END,
               atualizado_em = now()`,
        [
          tenantId,
          telefoneLimpo,
          conectado ? 'conectado' : 'desconectado',
          botAtivo ?? null,
          accessToken !== undefined,
          textoOuNull(accessToken),
        ]
      );
      if (phoneNumberId !== undefined) {
        await client.query(`UPDATE saloes SET whatsapp_phone_number_id = $2 WHERE id = $1`, [
          tenantId,
          phoneNumberIdLimpo,
        ]);
      }
    });
    const result = await queryWithTenant(tenantId, SELECT_INSTANCIA, [tenantId]);
    res.json(shape(result.rows[0]));
  } catch (error: any) {
    if (error?.code === '23505') {
      return res.status(409).json({ error: 'Este Phone number ID já está ligado a outro salão.' });
    }
    console.error('[ERROR] Falha ao atualizar instância do WhatsApp:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

// "Testar o bot": feeds one message through the same dialog the webhook
// uses, as if it came from this phone number, and returns the replies
// instead of sending them. It works before any Meta setup and whether or
// not the bot is switched on, and its bookings are real (origem = 'bot').
export const simularMensagem = async (req: Request, res: Response) => {
  const { telefone, nome, texto } = req.body as { telefone?: unknown; nome?: unknown; texto?: unknown };
  const digitos = typeof telefone === 'string' ? telefone.replace(/\D/g, '') : '';
  if (digitos.length < 10) {
    return res.status(400).json({ error: 'Informe um telefone com DDD.' });
  }
  if (typeof texto !== 'string' || !texto.trim()) {
    return res.status(400).json({ error: 'Escreva uma mensagem.' });
  }

  try {
    const { respostas } = await processarMensagem(
      req.user!.tenantId,
      { telefone: digitos, nome: textoOuNull(nome), texto: texto.trim() },
      { botAtivo: true }
    );
    res.json({ respostas });
  } catch (error) {
    console.error('[ERROR] Falha ao simular mensagem do bot:', error);
    res.status(500).json({ error: 'Erro interno no servidor.' });
  }
};

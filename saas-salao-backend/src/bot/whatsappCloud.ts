import crypto from 'crypto';

// Thin layer over the WhatsApp Business Cloud API (Meta): webhook signature
// check, inbound payload parsing and the outbound text send. Everything the
// bot *says* is decided in botAgendamento.ts; this file only moves bytes.

const GRAPH_API_VERSION = 'v21.0';

// Meta signs each webhook POST with the app secret: header
// "X-Hub-Signature-256: sha256=<hex HMAC of the raw body>".
export const assinaturaValida = (rawBody: Buffer | undefined, header: string | undefined, appSecret: string) => {
  if (!rawBody || !header?.startsWith('sha256=')) return false;
  const esperado = crypto.createHmac('sha256', appSecret).update(rawBody).digest();
  // Non-hex input decodes short, so the length check also rejects garbage.
  const recebido = Buffer.from(header.slice('sha256='.length), 'hex');
  return recebido.length === esperado.length && crypto.timingSafeEqual(recebido, esperado);
};

export interface MensagemRecebida {
  phoneNumberId: string;
  waId: string; // sender's WhatsApp id, digits only (e.g. 5511912345678)
  nome: string | null; // WhatsApp profile name
  waMessageId: string;
  // null for media/location/etc. — the bot only understands text for now.
  texto: string | null;
}

// Flattens Meta's entry[].changes[].value envelope into one item per
// inbound message. Delivery/read status callbacks carry no messages and
// are skipped.
export const extrairMensagens = (body: any): MensagemRecebida[] => {
  const mensagens: MensagemRecebida[] = [];
  for (const entry of Array.isArray(body?.entry) ? body.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      const value = change?.value;
      const phoneNumberId = value?.metadata?.phone_number_id;
      if (!phoneNumberId || !Array.isArray(value?.messages)) continue;
      const contatos: any[] = Array.isArray(value.contacts) ? value.contacts : [];
      for (const m of value.messages) {
        if (!m?.from || !m?.id) continue;
        const contato = contatos.find((c) => c?.wa_id === m.from) ?? contatos[0];
        let texto: string | null = null;
        if (m.type === 'text') texto = m.text?.body ?? null;
        else if (m.type === 'button') texto = m.button?.text ?? null;
        else if (m.type === 'interactive') {
          texto = m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? null;
        }
        mensagens.push({
          phoneNumberId: String(phoneNumberId),
          waId: String(m.from).replace(/\D/g, ''),
          nome: contato?.profile?.name ?? null,
          waMessageId: String(m.id),
          texto,
        });
      }
    }
  }
  return mensagens;
};

export interface Remetente {
  phoneNumberId: string;
  accessToken: string | null;
}

export type Enviador = (remetente: Remetente, para: string, texto: string) => Promise<void>;

// Without a token there's nothing to authenticate with, so the send is
// only logged — the reply is still stored in mensagens either way. This is
// what lets the bot run locally and in tests with no Meta account.
const enviarPelaCloudApi: Enviador = async ({ phoneNumberId, accessToken }, para, texto) => {
  if (!accessToken) {
    console.log(`[whatsapp] (simulado, sem token) para ${para}: ${texto}`);
    return;
  }
  const res = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to: para, type: 'text', text: { body: texto } }),
  });
  if (!res.ok) {
    throw new Error(`WhatsApp Cloud API respondeu ${res.status}: ${await res.text()}`);
  }
};

let enviador: Enviador = enviarPelaCloudApi;

export const enviarTexto: Enviador = (remetente, para, texto) => enviador(remetente, para, texto);

// Tests swap in a recorder; pass null to restore the real sender.
export const setEnviador = (fn: Enviador | null) => {
  enviador = fn ?? enviarPelaCloudApi;
};

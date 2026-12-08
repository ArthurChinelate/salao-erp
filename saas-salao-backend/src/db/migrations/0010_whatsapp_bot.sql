-- WhatsApp booking bot over the WhatsApp Business Cloud API (Meta).
--
-- Meta's webhook identifies the receiving number by its phone_number_id,
-- before any tenant context exists. saloes has no RLS (see 0001_init.sql),
-- so the id lives there, the same way the public page's slug does.
ALTER TABLE saloes ADD COLUMN IF NOT EXISTS whatsapp_phone_number_id text UNIQUE;

-- Per-salão Cloud API token (falls back to WHATSAPP_ACCESS_TOKEN when
-- null) and the gestor's on/off switch for automatic replies. The bot
-- starts off, so existing salões don't begin answering on deploy.
ALTER TABLE whatsapp_instancias ADD COLUMN IF NOT EXISTS access_token text;
ALTER TABLE whatsapp_instancias ADD COLUMN IF NOT EXISTS bot_ativo boolean NOT NULL DEFAULT false;

-- Where the bot is in its booking dialog with this cliente (chosen
-- serviço, offered options, ...). Empty = start from the menu.
ALTER TABLE conversas ADD COLUMN IF NOT EXISTS bot_estado jsonb NOT NULL DEFAULT '{}';

-- Meta retries webhook deliveries; the message id makes a retry a no-op.
ALTER TABLE mensagens ADD COLUMN IF NOT EXISTS wa_message_id text;
CREATE UNIQUE INDEX IF NOT EXISTS idx_mensagens_salao_wa_message_id
  ON mensagens (salao_id, wa_message_id) WHERE wa_message_id IS NOT NULL;

-- Módulo 5 "Reengajamento": the CRM dispatch screen records who sent each
-- outreach message (manually, via wa.me — no WhatsApp integration), same
-- "who did it" trail conversas.assumido_por keeps for the handoff inbox.
-- Nullable: rows from before this column existed (seed data) have no author.
ALTER TABLE mensagens_reengajamento ADD COLUMN enviado_por integer REFERENCES usuarios(id);

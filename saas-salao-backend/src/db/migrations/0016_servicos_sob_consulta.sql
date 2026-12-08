-- "Sob consulta" price: the serviço's price is agreed with each client, so
-- client views (página pública, agendamento online, WhatsApp bot) show
-- "Sob consulta" instead of a valor, and the comanda asks staff for the
-- real price before it closes. valor stays NOT NULL as a staff-only
-- reference (often 0), so agendamentos and comandas keep working as before.
ALTER TABLE servicos ADD COLUMN sob_consulta boolean NOT NULL DEFAULT false;

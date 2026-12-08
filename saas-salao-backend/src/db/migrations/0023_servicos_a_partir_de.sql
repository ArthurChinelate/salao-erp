-- "A partir de" price: valor is the serviço's starting price. Client views
-- (página pública, agendamento online, WhatsApp bot) show "a partir de R$ X",
-- and in the comanda staff can raise the item's valor to what was actually
-- charged (never below the starting price). A serviço is either sob consulta
-- or a partir de, never both.
ALTER TABLE servicos ADD COLUMN a_partir_de boolean NOT NULL DEFAULT false;
ALTER TABLE servicos ADD CONSTRAINT servicos_preco_modo_unico CHECK (NOT (a_partir_de AND sob_consulta));

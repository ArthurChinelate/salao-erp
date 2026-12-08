-- Concluir um atendimento (fechar a comanda) now records everything the
-- salão needs to audit it later: which produtos were really used on each
-- item (or an explicit "nenhum produto usado"), the agendado date/time,
-- the value staff confirmed was paid, and the comissão percentual applied.

-- Per item: true when staff ticked "Nenhum produto usado" at fechamento.
-- Otherwise the item's comanda_item_produtos rows hold the produtos that
-- were confirmed as used (replacing the serviço's default snapshot).
ALTER TABLE comanda_itens ADD COLUMN sem_produtos boolean NOT NULL DEFAULT false;

-- Snapshot of the agendamento's booked start, taken at fechamento, so a
-- later edit to the agendamento can't rewrite when the service was booked.
ALTER TABLE comandas ADD COLUMN agendado_para timestamptz;

-- The percentual used to compute comissoes.valor at fechamento (the
-- profissional's percentual can change later).
ALTER TABLE comissoes ADD COLUMN percentual numeric(5, 2);

-- Backfill the booked time for comandas already closed from an agendamento.
-- comandas has FORCE RLS, so loop salões with the tenant GUC set (same
-- pattern as 0008).
DO $$
DECLARE s record;
BEGIN
  FOR s IN SELECT id FROM saloes LOOP
    PERFORM set_config('app.current_tenant_id', s.id::text, true);
    UPDATE comandas co SET agendado_para = a.inicio
      FROM agendamentos a
     WHERE a.id = co.agendamento_id AND co.status = 'fechada' AND co.agendado_para IS NULL;
  END LOOP;
END $$;

-- Serviços get two names: "nome de mostra" is what clients see (página
-- pública, agendamento online, WhatsApp bot, their own account) and
-- "nome de consulta" is what staff see in analytics, lists and searches.
-- The old single nome becomes nome_consulta, and nome_mostra starts as a
-- copy of it so nothing changes for clients until the salão edits it.
ALTER TABLE servicos RENAME COLUMN nome TO nome_consulta;
ALTER TABLE servicos ADD COLUMN nome_mostra text;

-- "Remover serviço": a serviço with history (agendamentos/comanda itens)
-- can't be deleted without breaking that history and the analytics built
-- on it, so it's marked removido instead — hidden everywhere, but its old
-- agendamentos and comandas still show it. A serviço with no history is
-- deleted for real.
ALTER TABLE servicos ADD COLUMN removido_em timestamptz;

-- servicos has FORCE RLS, so loop salões with the tenant GUC set (same
-- pattern as 0008/0012).
DO $$
DECLARE s record;
BEGIN
  FOR s IN SELECT id FROM saloes LOOP
    PERFORM set_config('app.current_tenant_id', s.id::text, true);
    UPDATE servicos SET nome_mostra = nome_consulta WHERE nome_mostra IS NULL;
  END LOOP;
END $$;

ALTER TABLE servicos ALTER COLUMN nome_mostra SET NOT NULL;

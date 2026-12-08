-- Módulo — Estoque: histórico de movimentações. Every change to
-- produtos.quantidade_atual now leaves a row here, so the saldo on screen
-- can always be explained: entradas (compra/recebimento), saídas (perda,
-- uso interno, vencido), ajustes de contagem (inventário físico) and the
-- automatic consumo at comanda fechamento.
--
-- quantidade is the signed delta applied to the produto (+ entra, - sai);
-- saldo_apos is the produto's quantidade_atual right after it.
CREATE TABLE estoque_movimentacoes (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  produto_id integer NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('entrada', 'saida', 'ajuste', 'consumo')),
  quantidade numeric(10, 2) NOT NULL,
  saldo_apos numeric(10, 2) NOT NULL,
  observacao text,
  comanda_id integer,
  usuario_id integer REFERENCES usuarios(id),
  criado_em timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (produto_id, salao_id) REFERENCES produtos (id, salao_id),
  FOREIGN KEY (comanda_id, salao_id) REFERENCES comandas (id, salao_id)
);
CREATE INDEX estoque_movimentacoes_produto_idx ON estoque_movimentacoes (produto_id, criado_em DESC);

ALTER TABLE estoque_movimentacoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE estoque_movimentacoes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON estoque_movimentacoes
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Backfill: one "Saldo inicial" ajuste per existing produto with stock, so
-- the history of produtos created before this migration starts from the
-- saldo they already had. produtos has FORCE RLS, so each salão's rows are
-- only visible with that salão's tenant set (migrate.ts runs each file in
-- a transaction, so set_config(..., true) stays local to it).
DO $$
DECLARE
  s record;
BEGIN
  FOR s IN SELECT id FROM saloes LOOP
    PERFORM set_config('app.current_tenant_id', s.id::text, true);
    INSERT INTO estoque_movimentacoes (salao_id, produto_id, tipo, quantidade, saldo_apos, observacao, criado_em)
    SELECT salao_id, id, 'ajuste', quantidade_atual, quantidade_atual, 'Saldo inicial', criado_em
    FROM produtos
    WHERE quantidade_atual <> 0;
  END LOOP;
END $$;

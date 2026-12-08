-- Módulo — Estoque. A serviço may optionally consume one or more
-- produtos do estoque per use — a many-to-many link (servico_produtos)
-- mirroring the existing servicos_profissionais pattern, not a single
-- produto_id on servicos, so a serviço like "Coloração" can consume
-- both tinta and oxidante in one go.
CREATE TABLE produtos (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  nome text NOT NULL,
  unidade text NOT NULL DEFAULT 'un',
  quantidade_atual numeric(10, 2) NOT NULL DEFAULT 0,
  quantidade_minima numeric(10, 2) NOT NULL DEFAULT 0,
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id)
);
ALTER TABLE produtos ENABLE ROW LEVEL SECURITY;
ALTER TABLE produtos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON produtos
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

CREATE TABLE servico_produtos (
  salao_id integer NOT NULL REFERENCES saloes(id),
  servico_id integer NOT NULL,
  produto_id integer NOT NULL,
  quantidade_consumida numeric(10, 2) NOT NULL CHECK (quantidade_consumida > 0),
  PRIMARY KEY (servico_id, produto_id),
  FOREIGN KEY (servico_id, salao_id) REFERENCES servicos (id, salao_id),
  FOREIGN KEY (produto_id, salao_id) REFERENCES produtos (id, salao_id)
);
ALTER TABLE servico_produtos ENABLE ROW LEVEL SECURITY;
ALTER TABLE servico_produtos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON servico_produtos
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Snapshot of servico_produtos taken when a comanda_item is inserted
-- (same reasoning comanda_itens.valor already snapshots servicos.valor
-- for) — editing a serviço's estoque list later doesn't retroactively
-- change what an already-open comanda will deduct. Stock itself is
-- only decremented at comanda fechamento (same moment comissões are
-- generated), never at agendamento creation: a cancelled booking or an
-- abandoned/never-closed comanda must never touch estoque.
CREATE TABLE comanda_item_produtos (
  salao_id integer NOT NULL REFERENCES saloes(id),
  comanda_item_id integer NOT NULL,
  produto_id integer NOT NULL,
  quantidade_consumida numeric(10, 2) NOT NULL CHECK (quantidade_consumida > 0),
  PRIMARY KEY (comanda_item_id, produto_id),
  FOREIGN KEY (comanda_item_id, salao_id) REFERENCES comanda_itens (id, salao_id),
  FOREIGN KEY (produto_id, salao_id) REFERENCES produtos (id, salao_id)
);
ALTER TABLE comanda_item_produtos ENABLE ROW LEVEL SECURITY;
ALTER TABLE comanda_item_produtos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON comanda_item_produtos
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

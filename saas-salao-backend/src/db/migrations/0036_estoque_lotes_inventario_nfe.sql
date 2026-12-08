-- ERP · Estoque híbrido: lotes e validade, inventário periódico e entrada
-- de NF-e de fornecedor (XML) gerando estoque + contas a pagar.

CREATE TABLE notas_entrada (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  chave text NOT NULL CHECK (chave ~ '^[0-9]{44}$'),
  numero text,
  serie text,
  data_emissao timestamptz,
  fornecedor_id integer,
  emitente_cnpj text,
  emitente_nome text,
  valor_total numeric(12, 2) NOT NULL,
  xml text NOT NULL,
  importada_por integer REFERENCES usuarios(id),
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id),
  UNIQUE (salao_id, chave),
  FOREIGN KEY (fornecedor_id, salao_id) REFERENCES fornecedores (id, salao_id)
);
ALTER TABLE notas_entrada ENABLE ROW LEVEL SECURITY;
ALTER TABLE notas_entrada FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON notas_entrada
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

ALTER TABLE contas_pagar ADD CONSTRAINT contas_pagar_nota_fk
  FOREIGN KEY (nota_entrada_id, salao_id) REFERENCES notas_entrada (id, salao_id);

CREATE TABLE nota_entrada_itens (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  nota_entrada_id integer NOT NULL,
  numero_item integer NOT NULL,
  codigo_fornecedor text,
  ean text,
  descricao text NOT NULL,
  ncm text,
  unidade_comercial text,
  quantidade_comercial numeric(14, 4) NOT NULL,
  valor_unitario numeric(14, 6) NOT NULL,
  valor_total numeric(12, 2) NOT NULL,
  produto_id integer,
  fator_conversao numeric(12, 4) NOT NULL DEFAULT 1,
  quantidade_base numeric(14, 4) NOT NULL,
  FOREIGN KEY (nota_entrada_id, salao_id) REFERENCES notas_entrada (id, salao_id),
  FOREIGN KEY (produto_id, salao_id) REFERENCES produtos (id, salao_id)
);
ALTER TABLE nota_entrada_itens ENABLE ROW LEVEL SECURITY;
ALTER TABLE nota_entrada_itens FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON nota_entrada_itens
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- De-para do código do fornecedor para o produto (próximas notas já casam).
CREATE TABLE produto_codigos_fornecedor (
  salao_id integer NOT NULL REFERENCES saloes(id),
  fornecedor_id integer NOT NULL,
  codigo text NOT NULL,
  produto_id integer NOT NULL,
  fator_conversao numeric(12, 4) NOT NULL DEFAULT 1,
  PRIMARY KEY (fornecedor_id, codigo),
  FOREIGN KEY (fornecedor_id, salao_id) REFERENCES fornecedores (id, salao_id),
  FOREIGN KEY (produto_id, salao_id) REFERENCES produtos (id, salao_id)
);
ALTER TABLE produto_codigos_fornecedor ENABLE ROW LEVEL SECURITY;
ALTER TABLE produto_codigos_fornecedor FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON produto_codigos_fornecedor
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Lotes com validade. Saídas consomem primeiro o que vence antes (FEFO).
CREATE TABLE estoque_lotes (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  produto_id integer NOT NULL,
  lote text,
  validade date,
  quantidade numeric(14, 4) NOT NULL CHECK (quantidade >= 0),
  nota_entrada_id integer,
  criado_em timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (produto_id, salao_id) REFERENCES produtos (id, salao_id),
  FOREIGN KEY (nota_entrada_id, salao_id) REFERENCES notas_entrada (id, salao_id)
);
ALTER TABLE estoque_lotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE estoque_lotes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON estoque_lotes
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);
CREATE INDEX idx_estoque_lotes_validade ON estoque_lotes (salao_id, validade) WHERE quantidade > 0;

-- Inventário periódico: contagem física x sistema; ao fechar, as
-- diferenças viram movimentações 'inventario'.
CREATE TABLE inventarios (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  status text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'fechado', 'cancelado')),
  observacao text,
  criado_por integer REFERENCES usuarios(id),
  criado_em timestamptz NOT NULL DEFAULT now(),
  fechado_em timestamptz,
  UNIQUE (id, salao_id)
);
ALTER TABLE inventarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventarios FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON inventarios
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);
CREATE UNIQUE INDEX inventarios_um_aberto ON inventarios (salao_id) WHERE status = 'aberto';

CREATE TABLE inventario_itens (
  salao_id integer NOT NULL REFERENCES saloes(id),
  inventario_id integer NOT NULL,
  produto_id integer NOT NULL,
  quantidade_sistema numeric(14, 4) NOT NULL,
  quantidade_contada numeric(14, 4),
  PRIMARY KEY (inventario_id, produto_id),
  FOREIGN KEY (inventario_id, salao_id) REFERENCES inventarios (id, salao_id),
  FOREIGN KEY (produto_id, salao_id) REFERENCES produtos (id, salao_id)
);
ALTER TABLE inventario_itens ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventario_itens FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON inventario_itens
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Limite de custo de insumos sobre o preço do serviço para o alerta de
-- custo real do procedimento (ficha técnica).
ALTER TABLE saloes ADD COLUMN alerta_custo_insumo_percentual numeric(5, 2) NOT NULL DEFAULT 30;

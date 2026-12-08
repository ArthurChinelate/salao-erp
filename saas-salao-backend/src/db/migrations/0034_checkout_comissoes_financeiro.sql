-- ERP · Checkout (PDV), motor de comissões, recebíveis, cashback e split.
-- Tudo o que nasce no fechamento da comanda.

-- 1) Pagamentos mistos e divisão de conta: uma comanda pode ter vários
--    pagamentos (parte no Pix, parte no crédito...), cada um com quem pagou.
--    'cartao' continua aceito (registros antigos); o checkout novo usa
--    credito/debito, que geram recebíveis com taxa e prazo.
ALTER TABLE pagamentos DROP CONSTRAINT pagamentos_forma_check;
ALTER TABLE pagamentos ADD CONSTRAINT pagamentos_forma_check
  CHECK (forma IN ('sem_sinal', 'dinheiro', 'cartao', 'pix', 'credito', 'debito', 'cashback'));
ALTER TABLE pagamentos
  ADD COLUMN parcelas integer NOT NULL DEFAULT 1 CHECK (parcelas BETWEEN 1 AND 12),
  ADD COLUMN bandeira text,
  ADD COLUMN pagador_nome text;

-- 2) Gorjetas: o cliente paga junto na comanda e o valor é repassado
--    integralmente ao profissional (sem comissão nem imposto do salão).
CREATE TABLE gorjetas (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  comanda_id integer NOT NULL,
  profissional_id integer NOT NULL,
  valor numeric(10, 2) NOT NULL CHECK (valor > 0),
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'pago')),
  criado_em timestamptz NOT NULL DEFAULT now(),
  pago_em timestamptz,
  FOREIGN KEY (comanda_id, salao_id) REFERENCES comandas (id, salao_id),
  FOREIGN KEY (profissional_id, salao_id) REFERENCES profissionais (id, salao_id)
);
ALTER TABLE gorjetas ENABLE ROW LEVEL SECURITY;
ALTER TABLE gorjetas FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON gorjetas
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- 3) Estoque híbrido: produto de revenda vendido na comanda, com
--    conversão de unidades e custo para o motor de comissão/DRE.
--    unidade = unidade de baixa (g, ml, un); unidade_compra e
--    fator_conversao = quantas unidades de baixa vêm numa de compra
--    (ex.: tubo de 60 g -> fator 60; litro de oxidante -> 1000 ml).
--    custo_unitario = custo por unidade de baixa.
ALTER TABLE produtos
  ADD COLUMN tipo text NOT NULL DEFAULT 'insumo' CHECK (tipo IN ('insumo', 'revenda', 'ambos')),
  ADD COLUMN sku text,
  ADD COLUMN codigo_barras text,
  ADD COLUMN unidade_compra text,
  ADD COLUMN fator_conversao numeric(12, 4) NOT NULL DEFAULT 1 CHECK (fator_conversao > 0),
  ADD COLUMN custo_unitario numeric(12, 4) NOT NULL DEFAULT 0 CHECK (custo_unitario >= 0),
  ADD COLUMN preco_venda numeric(10, 2) CHECK (preco_venda >= 0),
  ADD COLUMN controla_validade boolean NOT NULL DEFAULT false,
  ADD COLUMN ncm text;
CREATE UNIQUE INDEX produtos_salao_sku_key ON produtos (salao_id, sku) WHERE sku IS NOT NULL;
CREATE UNIQUE INDEX produtos_salao_codigo_barras_key ON produtos (salao_id, codigo_barras) WHERE codigo_barras IS NOT NULL;

ALTER TABLE estoque_movimentacoes DROP CONSTRAINT estoque_movimentacoes_tipo_check;
ALTER TABLE estoque_movimentacoes ADD CONSTRAINT estoque_movimentacoes_tipo_check
  CHECK (tipo IN ('entrada', 'saida', 'ajuste', 'consumo', 'venda', 'inventario', 'compra'));

CREATE TABLE comanda_produtos (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  comanda_id integer NOT NULL,
  produto_id integer NOT NULL,
  quantidade numeric(10, 3) NOT NULL CHECK (quantidade > 0),
  valor_unitario numeric(10, 2) NOT NULL CHECK (valor_unitario >= 0),
  -- Profissional que indicou/vendeu (comissão de venda, opcional).
  profissional_id integer,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id),
  FOREIGN KEY (comanda_id, salao_id) REFERENCES comandas (id, salao_id),
  FOREIGN KEY (produto_id, salao_id) REFERENCES produtos (id, salao_id),
  FOREIGN KEY (profissional_id, salao_id) REFERENCES profissionais (id, salao_id)
);
ALTER TABLE comanda_produtos ENABLE ROW LEVEL SECURITY;
ALTER TABLE comanda_produtos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON comanda_produtos
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);
ALTER TABLE comandas ADD COLUMN valor_produtos numeric(10, 2) NOT NULL DEFAULT 0;

-- 4) Motor de comissionamento dinâmico. A regra mais específica vence:
--    serviço+profissional > serviço > categoria+profissional > categoria >
--    profissional > padrão do profissional (profissionais.comissao_percentual).
--    Cada regra diz se desconta a taxa da maquininha e/ou o custo dos
--    insumos aplicados antes de calcular o repasse.
CREATE TABLE regras_comissao (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  profissional_id integer,
  categoria text,
  servico_id integer,
  percentual numeric(5, 2) NOT NULL CHECK (percentual BETWEEN 0 AND 100),
  descontar_taxa_cartao boolean NOT NULL DEFAULT false,
  descontar_insumos boolean NOT NULL DEFAULT false,
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id),
  FOREIGN KEY (profissional_id, salao_id) REFERENCES profissionais (id, salao_id),
  FOREIGN KEY (servico_id, salao_id) REFERENCES servicos (id, salao_id),
  CHECK (servico_id IS NULL OR categoria IS NULL)
);
ALTER TABLE regras_comissao ENABLE ROW LEVEL SECURITY;
ALTER TABLE regras_comissao FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON regras_comissao
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);
CREATE UNIQUE INDEX regras_comissao_escopo_key ON regras_comissao
  (salao_id, COALESCE(profissional_id, 0), COALESCE(categoria, ''), COALESCE(servico_id, 0)) WHERE ativo;

-- Memória de cálculo de cada comissão (extrato auditável do profissional).
ALTER TABLE comissoes
  ADD COLUMN regra_id integer,
  ADD COLUMN base_bruta numeric(10, 2),
  ADD COLUMN desconto_taxa numeric(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN desconto_insumos numeric(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN base_calculo numeric(10, 2),
  ADD COLUMN comanda_produto_id integer,
  ADD CONSTRAINT comissoes_regra_fk FOREIGN KEY (regra_id, salao_id) REFERENCES regras_comissao (id, salao_id),
  ADD CONSTRAINT comissoes_comanda_produto_fk FOREIGN KEY (comanda_produto_id, salao_id) REFERENCES comanda_produtos (id, salao_id);

-- 5) Taxas e prazos das maquininhas (D+1, D+30, antecipação).
CREATE TABLE taxas_cartao (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  forma text NOT NULL CHECK (forma IN ('credito', 'debito', 'pix')),
  parcelas_de integer NOT NULL DEFAULT 1 CHECK (parcelas_de BETWEEN 1 AND 12),
  parcelas_ate integer NOT NULL DEFAULT 1 CHECK (parcelas_ate BETWEEN 1 AND 12),
  taxa_percentual numeric(5, 2) NOT NULL CHECK (taxa_percentual BETWEEN 0 AND 100),
  prazo_dias integer NOT NULL CHECK (prazo_dias >= 0),
  -- Taxa mensal cobrada para antecipar (pro rata dia).
  taxa_antecipacao_mensal numeric(5, 2) NOT NULL DEFAULT 0 CHECK (taxa_antecipacao_mensal >= 0),
  CHECK (parcelas_de <= parcelas_ate)
);
ALTER TABLE taxas_cartao ENABLE ROW LEVEL SECURITY;
ALTER TABLE taxas_cartao FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON taxas_cartao
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- 6) Contas a receber (inclui os recebíveis de cartão, um por parcela) e
--    contas a pagar (fornecedores, despesas, NF-e de compra).
CREATE TABLE contas_receber (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  descricao text NOT NULL,
  origem text NOT NULL DEFAULT 'manual' CHECK (origem IN ('manual', 'cartao', 'pix', 'assinatura')),
  pagamento_id integer,
  parcela integer,
  cliente_id integer,
  valor_bruto numeric(10, 2) NOT NULL CHECK (valor_bruto >= 0),
  taxa numeric(10, 2) NOT NULL DEFAULT 0,
  valor_liquido numeric(10, 2) NOT NULL,
  vencimento date NOT NULL,
  status text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'recebido', 'antecipado', 'cancelado')),
  recebido_em date,
  valor_recebido numeric(10, 2),
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id),
  FOREIGN KEY (pagamento_id, salao_id) REFERENCES pagamentos (id, salao_id),
  FOREIGN KEY (cliente_id, salao_id) REFERENCES clientes (id, salao_id)
);
ALTER TABLE contas_receber ENABLE ROW LEVEL SECURITY;
ALTER TABLE contas_receber FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON contas_receber
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);
CREATE INDEX idx_contas_receber_salao_venc ON contas_receber (salao_id, status, vencimento);

CREATE TABLE fornecedores (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  nome text NOT NULL,
  cnpj text,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id)
);
ALTER TABLE fornecedores ENABLE ROW LEVEL SECURITY;
ALTER TABLE fornecedores FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON fornecedores
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);
CREATE UNIQUE INDEX fornecedores_salao_cnpj_key ON fornecedores (salao_id, cnpj) WHERE cnpj IS NOT NULL;

CREATE TABLE contas_pagar (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  descricao text NOT NULL,
  -- Linha do DRE gerencial onde a despesa cai.
  categoria text NOT NULL DEFAULT 'despesa_operacional'
    CHECK (categoria IN ('compra_estoque', 'despesa_operacional', 'aluguel', 'pessoal', 'impostos', 'marketing', 'financeira', 'outros')),
  fornecedor_id integer,
  nota_entrada_id integer,
  valor numeric(10, 2) NOT NULL CHECK (valor > 0),
  vencimento date NOT NULL,
  status text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'pago', 'cancelado')),
  pago_em date,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id),
  FOREIGN KEY (fornecedor_id, salao_id) REFERENCES fornecedores (id, salao_id)
);
ALTER TABLE contas_pagar ENABLE ROW LEVEL SECURITY;
ALTER TABLE contas_pagar FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON contas_pagar
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);
CREATE INDEX idx_contas_pagar_salao_venc ON contas_pagar (salao_id, status, vencimento);

-- 7) Fidelidade: carteira de cashback com expiração. Cada crédito guarda
--    o saldo que ainda resta; o uso consome primeiro o que vence antes.
ALTER TABLE saloes
  ADD COLUMN cashback_percentual numeric(5, 2) NOT NULL DEFAULT 0 CHECK (cashback_percentual BETWEEN 0 AND 100),
  ADD COLUMN cashback_validade_dias integer NOT NULL DEFAULT 90 CHECK (cashback_validade_dias > 0),
  ADD COLUMN split_ativo boolean NOT NULL DEFAULT false,
  ADD COLUMN split_gateway text NOT NULL DEFAULT 'simulado';

CREATE TABLE carteira_movimentos (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  cliente_id integer NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('credito', 'uso', 'expiracao', 'estorno', 'ajuste')),
  valor numeric(10, 2) NOT NULL,
  saldo_restante numeric(10, 2),
  expira_em timestamptz,
  comanda_id integer,
  observacao text,
  criado_em timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (cliente_id, salao_id) REFERENCES clientes (id, salao_id),
  FOREIGN KEY (comanda_id, salao_id) REFERENCES comandas (id, salao_id),
  CHECK ((tipo = 'credito') = (saldo_restante IS NOT NULL))
);
ALTER TABLE carteira_movimentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE carteira_movimentos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON carteira_movimentos
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);
CREATE INDEX idx_carteira_cliente ON carteira_movimentos (salao_id, cliente_id, criado_em);

-- 8) Split de pagamentos (embedded finance). Ordem de divisão de cada
--    pagamento eletrônico entre a conta do salão e a do profissional
--    parceiro, enviada ao gateway configurado (adaptador em src/financeiro/split).
ALTER TABLE profissionais ADD COLUMN split_recebedor_id text;
CREATE TABLE split_pagamentos (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  pagamento_id integer NOT NULL,
  beneficiario text NOT NULL CHECK (beneficiario IN ('salao', 'profissional')),
  profissional_id integer,
  recebedor_id text,
  valor numeric(10, 2) NOT NULL CHECK (valor >= 0),
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'enviado', 'liquidado', 'falhou', 'estornado')),
  gateway text NOT NULL,
  gateway_ref text,
  criado_em timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (pagamento_id, salao_id) REFERENCES pagamentos (id, salao_id),
  FOREIGN KEY (profissional_id, salao_id) REFERENCES profissionais (id, salao_id),
  CHECK ((beneficiario = 'profissional') = (profissional_id IS NOT NULL))
);
ALTER TABLE split_pagamentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE split_pagamentos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON split_pagamentos
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

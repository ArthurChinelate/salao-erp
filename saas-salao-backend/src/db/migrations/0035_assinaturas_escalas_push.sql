-- ERP · Assinaturas (cobrança recorrente com bloqueio por inadimplência),
-- exceções de escala e notificações push do portal do profissional.

CREATE TABLE planos_assinatura (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  nome text NOT NULL,
  servico_id integer NOT NULL,
  sessoes_por_ciclo integer NOT NULL CHECK (sessoes_por_ciclo BETWEEN 1 AND 60),
  valor_mensal numeric(10, 2) NOT NULL CHECK (valor_mensal > 0),
  -- Dias depois do vencimento até o bloqueio automático.
  dias_carencia integer NOT NULL DEFAULT 5 CHECK (dias_carencia >= 0),
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id),
  FOREIGN KEY (servico_id, salao_id) REFERENCES servicos (id, salao_id)
);
ALTER TABLE planos_assinatura ENABLE ROW LEVEL SECURITY;
ALTER TABLE planos_assinatura FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON planos_assinatura
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

CREATE TABLE cliente_assinaturas (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  cliente_id integer NOT NULL,
  plano_id integer NOT NULL,
  status text NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa', 'inadimplente', 'bloqueada', 'cancelada')),
  forma_cobranca text NOT NULL DEFAULT 'pix' CHECK (forma_cobranca IN ('pix', 'credito', 'boleto', 'dinheiro')),
  dia_vencimento integer NOT NULL CHECK (dia_vencimento BETWEEN 1 AND 28),
  inicio date NOT NULL DEFAULT current_date,
  proxima_cobranca date NOT NULL,
  cancelada_em timestamptz,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id),
  FOREIGN KEY (cliente_id, salao_id) REFERENCES clientes (id, salao_id),
  FOREIGN KEY (plano_id, salao_id) REFERENCES planos_assinatura (id, salao_id)
);
ALTER TABLE cliente_assinaturas ENABLE ROW LEVEL SECURITY;
ALTER TABLE cliente_assinaturas FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON cliente_assinaturas
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

CREATE TABLE assinatura_cobrancas (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  assinatura_id integer NOT NULL,
  competencia date NOT NULL,
  vencimento date NOT NULL,
  valor numeric(10, 2) NOT NULL,
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'paga', 'cancelada')),
  paga_em timestamptz,
  forma text,
  conta_receber_id integer,
  UNIQUE (assinatura_id, competencia),
  FOREIGN KEY (assinatura_id, salao_id) REFERENCES cliente_assinaturas (id, salao_id),
  FOREIGN KEY (conta_receber_id, salao_id) REFERENCES contas_receber (id, salao_id)
);
ALTER TABLE assinatura_cobrancas ENABLE ROW LEVEL SECURITY;
ALTER TABLE assinatura_cobrancas FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assinatura_cobrancas
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Sessão do plano usada num item da comanda (valor 0 na comanda; a
-- comissão sai sobre o valor da sessão = mensalidade / sessões).
ALTER TABLE comanda_itens ADD COLUMN cliente_assinatura_id integer,
  ADD CONSTRAINT comanda_itens_assinatura_fk FOREIGN KEY (cliente_assinatura_id, salao_id)
    REFERENCES cliente_assinaturas (id, salao_id);

-- Exceções de escala: horas extras num dia específico (o profissional
-- trabalha fora da jornada). Folgas e intervalos pontuais continuam em
-- bloqueios_profissionais; a jornada semanal em horarios_profissionais.
CREATE TABLE excecoes_horario (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  profissional_id integer NOT NULL,
  data date NOT NULL,
  inicio time NOT NULL,
  fim time NOT NULL,
  motivo text,
  criado_em timestamptz NOT NULL DEFAULT now(),
  CHECK (inicio < fim),
  UNIQUE (profissional_id, data),
  FOREIGN KEY (profissional_id, salao_id) REFERENCES profissionais (id, salao_id)
);
ALTER TABLE excecoes_horario ENABLE ROW LEVEL SECURITY;
ALTER TABLE excecoes_horario FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON excecoes_horario
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Web Push (PWA do profissional): uma inscrição por navegador/aparelho.
CREATE TABLE push_inscricoes (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  usuario_id integer NOT NULL REFERENCES usuarios(id),
  endpoint text NOT NULL,
  p256dh text NOT NULL,
  auth text NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (endpoint)
);
ALTER TABLE push_inscricoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_inscricoes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON push_inscricoes
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Notificações do portal (também servem de feed quando o push não chega).
CREATE TABLE notificacoes (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  usuario_id integer NOT NULL REFERENCES usuarios(id),
  titulo text NOT NULL,
  corpo text NOT NULL,
  url text,
  lida boolean NOT NULL DEFAULT false,
  criado_em timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE notificacoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE notificacoes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON notificacoes
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);
CREATE INDEX idx_notificacoes_usuario ON notificacoes (salao_id, usuario_id, criado_em DESC);

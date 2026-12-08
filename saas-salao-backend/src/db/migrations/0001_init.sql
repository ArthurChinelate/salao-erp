-- Salões (tenants). White-label root of the multi-tenant model.
CREATE TABLE saloes (
  id serial PRIMARY KEY,
  nome text NOT NULL,
  logo_url text,
  criado_em timestamptz NOT NULL DEFAULT now()
);

-- Usuários (staff logins). No RLS here on purpose: login looks up by
-- email before any tenant context exists (queryWithTenant needs a
-- tenantId, which login doesn't have yet), so this table is filtered
-- at the application layer instead of by RLS.
CREATE TABLE usuarios (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  nome text NOT NULL,
  email text NOT NULL UNIQUE,
  senha_hash text NOT NULL,
  papel text NOT NULL CHECK (papel IN ('gestor', 'recepcao', 'profissional')),
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id)
);

-- Helper trigger for tables that track an updated_at-style column.
CREATE FUNCTION set_atualizado_em() RETURNS trigger AS $$
BEGIN
  NEW.atualizado_em = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- From here on, every table is tenant-scoped: RLS is enabled AND
-- forced (so even the owning app role salao_app is filtered), reading
-- app.current_tenant_id set per-request by queryWithTenant(). Any
-- query that skips queryWithTenant fails closed (sees zero rows)
-- rather than leaking cross-tenant data.

-- Módulo 10: profissionais (staff who have an agenda), extends usuarios.
CREATE TABLE profissionais (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  usuario_id integer NOT NULL UNIQUE,
  cor text NOT NULL DEFAULT '#64748B',
  comissao_percentual numeric(5, 2) NOT NULL DEFAULT 0,
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id),
  FOREIGN KEY (usuario_id, salao_id) REFERENCES usuarios (id, salao_id)
);
ALTER TABLE profissionais ENABLE ROW LEVEL SECURITY;
ALTER TABLE profissionais FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON profissionais
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Módulo 11: serviços (catalog), incl. tempo_retorno_dias used by the
-- reengagement/"vencidos" calculation in módulo 5.
CREATE TABLE servicos (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  nome text NOT NULL,
  categoria text,
  duracao_minutos integer NOT NULL,
  valor numeric(10, 2) NOT NULL,
  tempo_retorno_dias integer,
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id)
);
ALTER TABLE servicos ENABLE ROW LEVEL SECURITY;
ALTER TABLE servicos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON servicos
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Which professionals can perform which services (módulo 11 "Filtro
-- Inteligente de Profissionais").
CREATE TABLE servicos_profissionais (
  salao_id integer NOT NULL REFERENCES saloes(id),
  servico_id integer NOT NULL,
  profissional_id integer NOT NULL,
  PRIMARY KEY (servico_id, profissional_id),
  FOREIGN KEY (servico_id, salao_id) REFERENCES servicos (id, salao_id),
  FOREIGN KEY (profissional_id, salao_id) REFERENCES profissionais (id, salao_id)
);
ALTER TABLE servicos_profissionais ENABLE ROW LEVEL SECURITY;
ALTER TABLE servicos_profissionais FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON servicos_profissionais
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

CREATE TABLE clientes (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  nome text NOT NULL,
  telefone text NOT NULL,
  email text,
  observacoes text,
  atencao_especial boolean NOT NULL DEFAULT false,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id),
  UNIQUE (salao_id, telefone)
);
ALTER TABLE clientes ENABLE ROW LEVEL SECURITY;
ALTER TABLE clientes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON clientes
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Módulo 10-13: a agenda. No overlap-prevention constraint on purpose —
-- módulo 4 requires the system to be able to detect and *alert* on
-- overlapping bookings, which means overlaps must be representable,
-- not hard-blocked at the DB level.
CREATE TABLE agendamentos (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  cliente_id integer NOT NULL,
  servico_id integer NOT NULL,
  profissional_id integer NOT NULL,
  inicio timestamptz NOT NULL,
  fim timestamptz NOT NULL,
  valor numeric(10, 2) NOT NULL,
  status text NOT NULL DEFAULT 'confirmado'
    CHECK (status IN ('confirmado', 'concluido', 'cancelado', 'nao_compareceu')),
  origem text NOT NULL DEFAULT 'recepcao' CHECK (origem IN ('bot', 'recepcao')),
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id),
  FOREIGN KEY (cliente_id, salao_id) REFERENCES clientes (id, salao_id),
  FOREIGN KEY (servico_id, salao_id) REFERENCES servicos (id, salao_id),
  FOREIGN KEY (profissional_id, salao_id) REFERENCES profissionais (id, salao_id)
);
ALTER TABLE agendamentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE agendamentos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agendamentos
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);
CREATE INDEX idx_agendamentos_salao_inicio ON agendamentos (salao_id, inicio);
CREATE INDEX idx_agendamentos_salao_profissional_inicio ON agendamentos (salao_id, profissional_id, inicio);
CREATE TRIGGER agendamentos_set_atualizado_em
  BEFORE UPDATE ON agendamentos
  FOR EACH ROW EXECUTE FUNCTION set_atualizado_em();

-- Módulo 3: PDV Informativo. A comanda opens when service work starts
-- and closes only once the recepção records how the client paid.
CREATE TABLE comandas (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  cliente_id integer NOT NULL,
  agendamento_id integer,
  status text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'fechada')),
  valor_total numeric(10, 2) NOT NULL DEFAULT 0,
  aberta_em timestamptz NOT NULL DEFAULT now(),
  fechada_em timestamptz,
  UNIQUE (id, salao_id),
  FOREIGN KEY (cliente_id, salao_id) REFERENCES clientes (id, salao_id),
  FOREIGN KEY (agendamento_id, salao_id) REFERENCES agendamentos (id, salao_id)
);
ALTER TABLE comandas ENABLE ROW LEVEL SECURITY;
ALTER TABLE comandas FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON comandas
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);
CREATE INDEX idx_comandas_salao_status ON comandas (salao_id, status);

CREATE TABLE comanda_itens (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  comanda_id integer NOT NULL,
  servico_id integer NOT NULL,
  profissional_id integer NOT NULL,
  valor numeric(10, 2) NOT NULL,
  UNIQUE (id, salao_id),
  FOREIGN KEY (comanda_id, salao_id) REFERENCES comandas (id, salao_id),
  FOREIGN KEY (servico_id, salao_id) REFERENCES servicos (id, salao_id),
  FOREIGN KEY (profissional_id, salao_id) REFERENCES profissionais (id, salao_id)
);
ALTER TABLE comanda_itens ENABLE ROW LEVEL SECURITY;
ALTER TABLE comanda_itens FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON comanda_itens
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Módulo 3 "PIX para validar" + módulo 11 sinal registration. No
-- payment gateway by design: this only records what staff were told
-- happened, plus a manual validation checkpoint for PIX.
CREATE TABLE pagamentos (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  tipo text NOT NULL CHECK (tipo IN ('sinal', 'fechamento')),
  agendamento_id integer,
  comanda_id integer,
  forma text NOT NULL CHECK (forma IN ('sem_sinal', 'dinheiro', 'cartao', 'pix')),
  valor numeric(10, 2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'confirmado' CHECK (status IN ('confirmado', 'aguardando_validacao')),
  registrado_em timestamptz NOT NULL DEFAULT now(),
  validado_em timestamptz,
  UNIQUE (id, salao_id),
  FOREIGN KEY (agendamento_id, salao_id) REFERENCES agendamentos (id, salao_id),
  FOREIGN KEY (comanda_id, salao_id) REFERENCES comandas (id, salao_id),
  CHECK (num_nonnulls(agendamento_id, comanda_id) = 1)
);
ALTER TABLE pagamentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE pagamentos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pagamentos
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);
CREATE INDEX idx_pagamentos_salao_status_registrado ON pagamentos (salao_id, status, registrado_em);

-- Módulo 5 "Alerta de Acerto Financeiro": what's owed to each
-- professional. The system only ever surfaces this total — it never
-- transfers money.
CREATE TABLE comissoes (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  profissional_id integer NOT NULL,
  comanda_item_id integer,
  valor numeric(10, 2) NOT NULL,
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'pago')),
  criado_em timestamptz NOT NULL DEFAULT now(),
  pago_em timestamptz,
  FOREIGN KEY (profissional_id, salao_id) REFERENCES profissionais (id, salao_id),
  FOREIGN KEY (comanda_item_id, salao_id) REFERENCES comanda_itens (id, salao_id)
);
ALTER TABLE comissoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE comissoes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON comissoes
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);
CREATE INDEX idx_comissoes_salao_status ON comissoes (salao_id, status);

-- Módulo 6-9: human handoff inbox. A conversa enters aguardando_humano
-- when the bot can't resolve it; the bot is understood to be paused
-- for that cliente until status returns to bot_ativo.
CREATE TABLE conversas (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  cliente_id integer NOT NULL,
  status text NOT NULL DEFAULT 'bot_ativo' CHECK (status IN ('bot_ativo', 'aguardando_humano', 'resolvido')),
  natureza text CHECK (natureza IN ('reclamacao', 'impasse', 'outros')),
  gravidade text CHECK (gravidade IN ('critico', 'medio', 'baixo')),
  motivo text,
  assumido_por integer REFERENCES usuarios(id),
  criado_em timestamptz NOT NULL DEFAULT now(),
  ultima_mensagem_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id),
  FOREIGN KEY (cliente_id, salao_id) REFERENCES clientes (id, salao_id)
);
ALTER TABLE conversas ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversas FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON conversas
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);
CREATE INDEX idx_conversas_salao_status_ultima_mensagem ON conversas (salao_id, status, ultima_mensagem_em);

CREATE TABLE mensagens (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  conversa_id integer NOT NULL,
  remetente text NOT NULL CHECK (remetente IN ('cliente', 'bot', 'humano')),
  texto text NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conversa_id, salao_id) REFERENCES conversas (id, salao_id)
);
ALTER TABLE mensagens ENABLE ROW LEVEL SECURITY;
ALTER TABLE mensagens FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mensagens
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);
CREATE INDEX idx_mensagens_salao_conversa_criado ON mensagens (salao_id, conversa_id, criado_em);

-- Módulo 5 "Reengajamento": log of outreach actually sent. Who is
-- "vencido" is computed on read from agendamentos + servicos.tempo_retorno_dias,
-- not stored, to avoid a second source of truth.
CREATE TABLE mensagens_reengajamento (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  cliente_id integer NOT NULL,
  prioridade text CHECK (prioridade IN ('alta', 'media', 'baixa')),
  enviado_em timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (cliente_id, salao_id) REFERENCES clientes (id, salao_id)
);
ALTER TABLE mensagens_reengajamento ENABLE ROW LEVEL SECURITY;
ALTER TABLE mensagens_reengajamento FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mensagens_reengajamento
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);
CREATE INDEX idx_mensagens_reengajamento_salao_enviado ON mensagens_reengajamento (salao_id, enviado_em);

-- Módulo 5 "Saúde do bot": one WhatsApp instance per salão.
CREATE TABLE whatsapp_instancias (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL UNIQUE REFERENCES saloes(id),
  telefone text,
  status text NOT NULL DEFAULT 'desconectado' CHECK (status IN ('conectado', 'desconectado')),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE whatsapp_instancias ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_instancias FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON whatsapp_instancias
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Módulo 4 "Atenção agora": catch-all for alerts that aren't already
-- derivable from another table (PIX/fechamento aging and comissões
-- pendentes are computed straight from pagamentos/comandas/comissoes
-- instead of duplicated here). Covers ad hoc/event alerts like a
-- professional reporting a delay. Not a full inventory system — if
-- stock tracking becomes a real feature later, estoque_minimo alerts
-- should be generated from that instead of typed in here by hand.
CREATE TABLE alertas (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  tipo text NOT NULL,
  mensagem text NOT NULL,
  severidade text NOT NULL DEFAULT 'medio' CHECK (severidade IN ('critico', 'medio', 'baixo')),
  resolvido boolean NOT NULL DEFAULT false,
  criado_em timestamptz NOT NULL DEFAULT now(),
  resolvido_em timestamptz
);
ALTER TABLE alertas ENABLE ROW LEVEL SECURITY;
ALTER TABLE alertas FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON alertas
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);
CREATE INDEX idx_alertas_salao_resolvido_criado ON alertas (salao_id, resolvido, criado_em);

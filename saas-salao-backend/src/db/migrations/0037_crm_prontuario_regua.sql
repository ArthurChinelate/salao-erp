-- ERP · CRM: prontuário/anamnese (fórmulas, alergias, termos assinados,
-- fotos antes/depois) e régua de relacionamento via WhatsApp (lembrete com
-- confirmação em um clique, NPS e alerta de retorno).

CREATE TABLE anamnese_modelos (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  nome text NOT NULL,
  -- [{ "id": "gestante", "rotulo": "Está gestante?", "tipo": "sim_nao" | "texto" | "numero" | "escolha", "opcoes": [...] }]
  campos jsonb NOT NULL DEFAULT '[]',
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id)
);
ALTER TABLE anamnese_modelos ENABLE ROW LEVEL SECURITY;
ALTER TABLE anamnese_modelos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON anamnese_modelos
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Prontuário: só inserção. Corrigir = invalidar (com motivo) e registrar de novo.
CREATE TABLE prontuario_registros (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  cliente_id integer NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('anamnese', 'formula', 'alergia', 'observacao')),
  modelo_id integer,
  respostas jsonb,
  -- { "itens": [{ "produtoId": 1, "produto": "Tinta 7.0", "quantidade": 30, "unidade": "g" }], "oxidante": "20 vol", "pausaMinutos": 35, "observacao": "..." }
  formula jsonb,
  texto text,
  gravidade text CHECK (gravidade IN ('leve', 'moderada', 'grave')),
  agendamento_id integer,
  usuario_id integer REFERENCES usuarios(id),
  criado_em timestamptz NOT NULL DEFAULT now(),
  invalidado_em timestamptz,
  invalidado_por integer REFERENCES usuarios(id),
  motivo_invalidacao text,
  UNIQUE (id, salao_id),
  FOREIGN KEY (cliente_id, salao_id) REFERENCES clientes (id, salao_id),
  FOREIGN KEY (modelo_id, salao_id) REFERENCES anamnese_modelos (id, salao_id),
  FOREIGN KEY (agendamento_id, salao_id) REFERENCES agendamentos (id, salao_id)
);
CREATE INDEX idx_prontuario_cliente ON prontuario_registros (salao_id, cliente_id, criado_em DESC);
ALTER TABLE prontuario_registros ENABLE ROW LEVEL SECURITY;
ALTER TABLE prontuario_registros FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON prontuario_registros
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

CREATE TABLE termos_consentimento (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  titulo text NOT NULL,
  texto text NOT NULL,
  versao integer NOT NULL DEFAULT 1,
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id)
);
ALTER TABLE termos_consentimento ENABLE ROW LEVEL SECURITY;
ALTER TABLE termos_consentimento FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON termos_consentimento
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Termo assinado: guarda o texto exato que a cliente viu, a assinatura
-- desenhada (PNG), IP, navegador e um SHA-256 de tudo isso, para provar
-- depois que nada foi alterado.
CREATE TABLE consentimentos_assinados (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  cliente_id integer NOT NULL,
  termo_id integer NOT NULL,
  termo_titulo text NOT NULL,
  termo_versao integer NOT NULL,
  texto text NOT NULL,
  nome_assinante text NOT NULL,
  assinatura_png text NOT NULL,
  hash_sha256 text NOT NULL,
  ip text,
  user_agent text,
  agendamento_id integer,
  usuario_id integer REFERENCES usuarios(id),
  assinado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id),
  FOREIGN KEY (cliente_id, salao_id) REFERENCES clientes (id, salao_id),
  FOREIGN KEY (termo_id, salao_id) REFERENCES termos_consentimento (id, salao_id),
  FOREIGN KEY (agendamento_id, salao_id) REFERENCES agendamentos (id, salao_id)
);
ALTER TABLE consentimentos_assinados ENABLE ROW LEVEL SECURITY;
ALTER TABLE consentimentos_assinados FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON consentimentos_assinados
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Fotos antes/depois no próprio banco (o disco do Render free é efêmero).
CREATE TABLE cliente_fotos (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  cliente_id integer NOT NULL,
  agendamento_id integer,
  momento text NOT NULL CHECK (momento IN ('antes', 'depois', 'outro')),
  mime text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  conteudo bytea NOT NULL,
  legenda text,
  usuario_id integer REFERENCES usuarios(id),
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id),
  FOREIGN KEY (cliente_id, salao_id) REFERENCES clientes (id, salao_id),
  FOREIGN KEY (agendamento_id, salao_id) REFERENCES agendamentos (id, salao_id)
);
CREATE INDEX idx_cliente_fotos_cliente ON cliente_fotos (salao_id, cliente_id);
ALTER TABLE cliente_fotos ENABLE ROW LEVEL SECURITY;
ALTER TABLE cliente_fotos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON cliente_fotos
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Régua de relacionamento. Config por unidade em saloes (sem RLS).
ALTER TABLE saloes ADD COLUMN regua_lembrete_ativo boolean NOT NULL DEFAULT true;
ALTER TABLE saloes ADD COLUMN regua_lembrete_horas integer NOT NULL DEFAULT 24 CHECK (regua_lembrete_horas BETWEEN 1 AND 168);
ALTER TABLE saloes ADD COLUMN regua_nps_ativo boolean NOT NULL DEFAULT true;
ALTER TABLE saloes ADD COLUMN regua_nps_horas_apos integer NOT NULL DEFAULT 2 CHECK (regua_nps_horas_apos BETWEEN 0 AND 72);
ALTER TABLE saloes ADD COLUMN regua_retorno_ativo boolean NOT NULL DEFAULT true;
ALTER TABLE saloes ADD COLUMN regua_retorno_antecedencia_dias integer NOT NULL DEFAULT 0 CHECK (regua_retorno_antecedencia_dias BETWEEN 0 AND 30);

-- Opt-out da cliente (LGPD): sem mensagens automáticas.
ALTER TABLE clientes ADD COLUMN aceita_mensagens boolean NOT NULL DEFAULT true;
ALTER TABLE agendamentos ADD COLUMN confirmado_cliente_em timestamptz;

CREATE TABLE regua_envios (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  tipo text NOT NULL CHECK (tipo IN ('lembrete', 'nps', 'retorno')),
  -- Evita repetir o mesmo disparo: 'lembrete:<agendamento>', 'retorno:<cliente>:<servico>:<ultima visita>'...
  chave text NOT NULL,
  cliente_id integer NOT NULL,
  agendamento_id integer,
  servico_id integer,
  -- "<salao_id>.<aleatório>": o salão vem no token porque o link público
  -- chega antes de existir contexto de tenant.
  token text NOT NULL UNIQUE,
  telefone text NOT NULL,
  texto text NOT NULL,
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'enviado', 'falhou', 'sem_canal', 'cancelado')),
  agendar_para timestamptz NOT NULL DEFAULT now(),
  tentativas integer NOT NULL DEFAULT 0,
  erro text,
  enviado_em timestamptz,
  respondido_em timestamptz,
  resposta text,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salao_id, chave),
  UNIQUE (id, salao_id),
  FOREIGN KEY (cliente_id, salao_id) REFERENCES clientes (id, salao_id),
  FOREIGN KEY (agendamento_id, salao_id) REFERENCES agendamentos (id, salao_id)
);
CREATE INDEX idx_regua_envios_fila ON regua_envios (salao_id, status, agendar_para);
ALTER TABLE regua_envios ENABLE ROW LEVEL SECURITY;
ALTER TABLE regua_envios FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON regua_envios
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

CREATE TABLE nps_respostas (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  agendamento_id integer NOT NULL,
  cliente_id integer NOT NULL,
  profissional_id integer,
  nota integer NOT NULL CHECK (nota BETWEEN 0 AND 10),
  comentario text,
  respondido_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salao_id, agendamento_id),
  FOREIGN KEY (agendamento_id, salao_id) REFERENCES agendamentos (id, salao_id),
  FOREIGN KEY (cliente_id, salao_id) REFERENCES clientes (id, salao_id)
);
ALTER TABLE nps_respostas ENABLE ROW LEVEL SECURITY;
ALTER TABLE nps_respostas FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON nps_respostas
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Client accounts on the public salão page (/s/:slug): a client signs up
-- with nome, e-mail, telefone and CPF, and needs to be logged in to book
-- online. Accounts are per salão and separate from staff logins (usuarios).
--
-- The personal data itself lives on the CRM record (clientes) the account
-- is linked to, so the recepção keeps seeing one cliente per person; the
-- account only adds the login and the LGPD consent record.

-- CPF: digits only. Unique per salão, so one person is one cliente.
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS cpf text;
ALTER TABLE clientes DROP CONSTRAINT IF EXISTS clientes_cpf_check;
ALTER TABLE clientes ADD CONSTRAINT clientes_cpf_check CHECK (cpf ~ '^[0-9]{11}$');
CREATE UNIQUE INDEX IF NOT EXISTS clientes_salao_cpf_key ON clientes (salao_id, cpf) WHERE cpf IS NOT NULL;

-- LGPD consent given outside an account: the WhatsApp bot asks for the same
-- data an account needs (nome, e-mail, CPF; the phone is WhatsApp's) and
-- records the client's consent here. Account holders' consent lives on
-- contas_clientes.
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS consentimento_em timestamptz;
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS consentimento_versao text;

CREATE TABLE IF NOT EXISTS contas_clientes (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  cliente_id integer NOT NULL,
  -- Login e-mail, lowercased. Kept equal to clientes.email.
  email text NOT NULL,
  senha_hash text NOT NULL,
  -- LGPD: when consent was given and to which version of the privacy
  -- notice. registrado_por = the staff member who recorded the client's
  -- consent when the salão created the account; null = the client ticked
  -- the box on the page themself.
  consentimento_em timestamptz NOT NULL,
  consentimento_versao text NOT NULL,
  consentimento_registrado_por integer REFERENCES usuarios(id),
  -- The client asked for their data to be deleted: login stops working at
  -- once, and the recepção completes it (anonymizing the cliente record).
  exclusao_solicitada_em timestamptz,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salao_id, email),
  UNIQUE (cliente_id),
  FOREIGN KEY (cliente_id, salao_id) REFERENCES clientes (id, salao_id)
);
ALTER TABLE contas_clientes ENABLE ROW LEVEL SECURITY;
ALTER TABLE contas_clientes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON contas_clientes;
CREATE POLICY tenant_isolation ON contas_clientes
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

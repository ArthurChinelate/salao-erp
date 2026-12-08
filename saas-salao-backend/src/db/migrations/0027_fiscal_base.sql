-- Emissão fiscal própria, fase 0 (base): o salão vira o próprio emissor de
-- NFS-e (padrão nacional) e, depois, de NFC-e. Sem API terceira: o sistema
-- assina o XML com o certificado A1 do salão e fala direto com o governo.
-- Ver ROADMAP "Emissão fiscal".

-- Dados fiscais do salão (um por salão).
CREATE TABLE salao_fiscal (
  salao_id integer PRIMARY KEY REFERENCES saloes(id),
  cnpj text NOT NULL CHECK (cnpj ~ '^[0-9]{14}$'),
  razao_social text NOT NULL,
  nome_fantasia text,
  inscricao_municipal text,
  inscricao_estadual text,
  regime text NOT NULL CHECK (regime IN ('mei', 'simples', 'normal')),
  -- Endereço do emitente, como sai nas notas.
  logradouro text NOT NULL,
  numero text NOT NULL,
  complemento text,
  bairro text NOT NULL,
  cep text NOT NULL CHECK (cep ~ '^[0-9]{8}$'),
  codigo_municipio text NOT NULL CHECK (codigo_municipio ~ '^[0-9]{7}$'), -- IBGE
  municipio text NOT NULL,
  uf text NOT NULL CHECK (uf ~ '^[A-Z]{2}$'),
  ambiente text NOT NULL DEFAULT 'homologacao' CHECK (ambiente IN ('homologacao', 'producao')),
  -- Numeração controlada pelo sistema. A série da DPS é própria do sistema para não
  -- colidir com notas que o salão emite à mão no Emissor Nacional.
  serie_dps integer NOT NULL DEFAULT 900 CHECK (serie_dps BETWEEN 1 AND 99999),
  proximo_numero_dps bigint NOT NULL DEFAULT 1 CHECK (proximo_numero_dps > 0),
  serie_nfce integer NOT NULL DEFAULT 1 CHECK (serie_nfce BETWEEN 0 AND 999),
  proximo_numero_nfce bigint NOT NULL DEFAULT 1 CHECK (proximo_numero_nfce > 0),
  -- CSC da NFC-e (fase 4): o id é público, o código vai cifrado.
  csc_id text,
  csc_cifrado bytea,
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE salao_fiscal ENABLE ROW LEVEL SECURITY;
ALTER TABLE salao_fiscal FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON salao_fiscal
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Cofre do certificado A1. O .pfx e a senha só existem cifrados (AES-256-GCM,
-- chave mestra em FISCAL_MASTER_KEY, fora do banco); o resto são metadados
-- lidos do certificado para a tela e os alertas de vencimento.
CREATE TABLE certificados_fiscais (
  salao_id integer PRIMARY KEY REFERENCES saloes(id),
  pfx_cifrado bytea NOT NULL,
  senha_cifrada bytea NOT NULL,
  titular text NOT NULL,
  cnpj text NOT NULL CHECK (cnpj ~ '^[0-9]{14}$'),
  emissor text NOT NULL,
  serial text NOT NULL,
  valido_de timestamptz NOT NULL,
  valido_ate timestamptz NOT NULL,
  enviado_em timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE certificados_fiscais ENABLE ROW LEVEL SECURITY;
ALTER TABLE certificados_fiscais FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON certificados_fiscais
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Fila e registro das notas. O worker fiscal pega as pendentes; telas nunca
-- falam com o governo, só gravam aqui.
CREATE TABLE notas_fiscais (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  tipo text NOT NULL CHECK (tipo IN ('nfse', 'nfce')),
  comanda_id integer,
  ambiente text NOT NULL CHECK (ambiente IN ('homologacao', 'producao')),
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN (
    'pendente', 'processando', 'assinada', 'autorizada', 'rejeitada', 'cancelada', 'contingencia', 'erro'
  )),
  serie integer,
  numero bigint,
  chave text,
  protocolo text,
  motivo text,
  xml_gerado text,
  xml_assinado text,
  xml_autorizado text,
  tentativas integer NOT NULL DEFAULT 0,
  proxima_tentativa_em timestamptz NOT NULL DEFAULT now(),
  processando_desde timestamptz,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id),
  FOREIGN KEY (comanda_id, salao_id) REFERENCES comandas (id, salao_id)
);
ALTER TABLE notas_fiscais ENABLE ROW LEVEL SECURITY;
ALTER TABLE notas_fiscais FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON notas_fiscais
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);
CREATE INDEX idx_notas_fiscais_fila ON notas_fiscais (salao_id, status, proxima_tentativa_em);
CREATE UNIQUE INDEX notas_fiscais_numero_key ON notas_fiscais (salao_id, tipo, ambiente, serie, numero)
  WHERE numero IS NOT NULL;

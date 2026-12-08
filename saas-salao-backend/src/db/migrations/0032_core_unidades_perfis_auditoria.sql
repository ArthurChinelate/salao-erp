-- ERP · Core e arquitetura base
--
-- 1) Multi-tenant e multi-unidade. Cada salão (tenant, isolado por RLS)
--    passa a pertencer a uma EMPRESA (rede/grupo/franquia). Uma empresa pode
--    ter várias unidades (filiais); os dados de cada unidade continuam
--    isolados pelo RLS por salao_id. O acesso de um usuário a outras
--    unidades da mesma empresa fica em usuario_unidades.
CREATE TABLE empresas (
  id serial PRIMARY KEY,
  nome text NOT NULL,
  cnpj_raiz text,
  criado_em timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE saloes ADD COLUMN empresa_id integer REFERENCES empresas(id);
ALTER TABLE saloes ADD COLUMN nome_unidade text;

-- Cada salão existente vira a unidade "Matriz" da sua própria empresa.
DO $$
DECLARE
  s record;
  e_id integer;
BEGIN
  FOR s IN SELECT id, nome FROM saloes WHERE empresa_id IS NULL LOOP
    INSERT INTO empresas (nome) VALUES (s.nome) RETURNING id INTO e_id;
    UPDATE saloes SET empresa_id = e_id, nome_unidade = 'Matriz' WHERE id = s.id;
  END LOOP;
END $$;
ALTER TABLE saloes ALTER COLUMN empresa_id SET NOT NULL;

-- Um salão criado sem empresa (criar-salao, testes) ganha a sua própria.
CREATE FUNCTION saloes_empresa_padrao() RETURNS trigger AS $$
BEGIN
  IF NEW.empresa_id IS NULL THEN
    INSERT INTO empresas (nome) VALUES (NEW.nome) RETURNING id INTO NEW.empresa_id;
    NEW.nome_unidade := COALESCE(NEW.nome_unidade, 'Matriz');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER saloes_empresa_padrao BEFORE INSERT ON saloes
  FOR EACH ROW EXECUTE FUNCTION saloes_empresa_padrao();

-- 2) Perfis granulares (RBAC). papel continua sendo o papel técnico que as
--    rotas antigas conhecem (gestor/recepcao/profissional), e o novo papel
--    'contador' não abre nenhuma rota operacional. perfil é o perfil de
--    negócio, de onde vêm as permissões finas (src/auth/permissoes.ts):
--    dono e gerente -> gestor; recepcionista -> recepcao;
--    profissional (parceiro) -> profissional; contador -> contador.
ALTER TABLE usuarios DROP CONSTRAINT usuarios_papel_check;
ALTER TABLE usuarios ADD CONSTRAINT usuarios_papel_check
  CHECK (papel IN ('gestor', 'recepcao', 'profissional', 'contador'));
ALTER TABLE usuarios ADD COLUMN perfil text;
UPDATE usuarios SET perfil = CASE papel
  WHEN 'gestor' THEN 'dono'
  WHEN 'recepcao' THEN 'recepcionista'
  ELSE papel END;
ALTER TABLE usuarios ALTER COLUMN perfil SET NOT NULL;

-- Quem cria um usuário só com papel (código anterior ao ERP) recebe o
-- perfil equivalente: gestor -> dono, recepcao -> recepcionista.
CREATE FUNCTION usuarios_perfil_padrao() RETURNS trigger AS $$
BEGIN
  IF NEW.perfil IS NULL OR (TG_OP = 'UPDATE' AND NEW.papel IS DISTINCT FROM OLD.papel AND NEW.perfil = OLD.perfil) THEN
    NEW.perfil := CASE NEW.papel WHEN 'gestor' THEN 'dono' WHEN 'recepcao' THEN 'recepcionista' ELSE NEW.papel END;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER usuarios_perfil_padrao BEFORE INSERT OR UPDATE ON usuarios
  FOR EACH ROW EXECUTE FUNCTION usuarios_perfil_padrao();
ALTER TABLE usuarios ADD CONSTRAINT usuarios_perfil_check
  CHECK (perfil IN ('dono', 'gerente', 'recepcionista', 'profissional', 'contador'));
ALTER TABLE usuarios ADD CONSTRAINT usuarios_perfil_papel_check CHECK (
  (perfil IN ('dono', 'gerente') AND papel = 'gestor') OR
  (perfil = 'recepcionista' AND papel = 'recepcao') OR
  (perfil = 'profissional' AND papel = 'profissional') OR
  (perfil = 'contador' AND papel = 'contador')
);

-- Acesso a outras unidades da mesma empresa (o salão "de casa" do usuário
-- é usuarios.salao_id e não precisa de linha aqui). Sem RLS: é lido antes de
-- existir contexto de tenant (troca de unidade), como usuarios/saloes.
CREATE TABLE usuario_unidades (
  usuario_id integer NOT NULL REFERENCES usuarios(id),
  salao_id integer NOT NULL REFERENCES saloes(id),
  perfil text NOT NULL CHECK (perfil IN ('dono', 'gerente', 'recepcionista', 'contador')),
  criado_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (usuario_id, salao_id)
);

-- 3) Auditoria e logs de segurança. Somente inserção: um gatilho recusa
--    UPDATE e DELETE, então nem o próprio sistema reescreve o histórico.
CREATE TABLE auditoria_logs (
  id bigserial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  usuario_id integer REFERENCES usuarios(id),
  usuario_nome text,
  perfil text,
  acao text NOT NULL,
  entidade text NOT NULL,
  entidade_id text,
  detalhes jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip text,
  criado_em timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE auditoria_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE auditoria_logs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON auditoria_logs
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);
CREATE INDEX idx_auditoria_salao_criado ON auditoria_logs (salao_id, criado_em DESC);
CREATE INDEX idx_auditoria_salao_entidade ON auditoria_logs (salao_id, entidade, entidade_id);

-- Única exceção: o expurgo de um tenant inteiro (encerramento de contrato,
-- testes), que liga app.expurgo_tenant na própria transação.
CREATE FUNCTION auditoria_somente_insercao() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('app.expurgo_tenant', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'auditoria_logs é somente inserção';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER auditoria_logs_imutavel
  BEFORE UPDATE OR DELETE ON auditoria_logs
  FOR EACH ROW EXECUTE FUNCTION auditoria_somente_insercao();

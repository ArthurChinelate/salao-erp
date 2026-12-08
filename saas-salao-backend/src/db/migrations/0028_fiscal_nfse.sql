-- Emissão fiscal própria, fase 1: NFS-e Nacional (DPS → Sefin Nacional).

-- Código de tributação nacional (cTribNac, 6 dígitos: item + subitem +
-- desdobramento da LC 116). 060101 = cabeleireiros, manicuros, pedicuros.
-- Uma DPS só leva um cTribNac, então a comanda vira uma nota por código.
ALTER TABLE servicos
  ADD COLUMN codigo_tributacao_nacional text NOT NULL DEFAULT '060101'
    CHECK (codigo_tributacao_nacional ~ '^[0-9]{6}$'),
  ADD COLUMN codigo_nbs text CHECK (codigo_nbs ~ '^[0-9]{9}$');

-- Lei do Salão Parceiro: o profissional-parceiro tem CNPJ (em geral MEI) e a
-- cota-parte dele (a comissão do item) sai da base do ISS do salão, como
-- dedução tpDedRed 9 ("Profissional parceiro") na DPS.
ALTER TABLE profissionais
  ADD COLUMN parceiro_cnpj text CHECK (parceiro_cnpj ~ '^[0-9]{14}$'),
  ADD COLUMN parceiro_razao_social text;

ALTER TABLE salao_fiscal
  -- Só para ME/EPP do Simples (opSimpNac 3): 1 = federais e ISS pelo Simples,
  -- 2 = ISS por fora, 3 = tudo por fora.
  ADD COLUMN regime_apuracao_sn smallint NOT NULL DEFAULT 1 CHECK (regime_apuracao_sn IN (1, 2, 3)),
  -- Alíquota do ISS: só vai na nota quando o ISS não é apurado pelo Simples.
  ADD COLUMN aliquota_iss numeric(5, 2) CHECK (aliquota_iss >= 0 AND aliquota_iss <= 5),
  -- Percentual aproximado dos tributos (Lei 12.741, do contador): o dos
  -- serviços vai na NFS-e (pTotTribSN); o dos produtos, na NFC-e. Padrões do
  -- Nosso Ritual (dono, 2026-11-29): 6% serviços, 8% produtos.
  ADD COLUMN percentual_tributos_sn numeric(5, 2) NOT NULL DEFAULT 6
    CHECK (percentual_tributos_sn >= 0 AND percentual_tributos_sn <= 100),
  ADD COLUMN percentual_tributos_produtos numeric(5, 2) NOT NULL DEFAULT 8
    CHECK (percentual_tributos_produtos >= 0 AND percentual_tributos_produtos <= 100);

ALTER TABLE notas_fiscais
  ADD COLUMN id_dps text,
  -- Número da NFS-e que a Sefin deu (nNFSe); numero continua sendo o da DPS.
  ADD COLUMN numero_nfse text,
  ADD COLUMN codigo_tributacao_nacional text,
  ADD COLUMN valor numeric(10, 2),
  ADD COLUMN autorizada_em timestamptz,
  ADD COLUMN cancelada_em timestamptz;
CREATE UNIQUE INDEX notas_fiscais_id_dps_key ON notas_fiscais (salao_id, ambiente, id_dps) WHERE id_dps IS NOT NULL;
-- Uma NFS-e viva por comanda e código de serviço (rejeitada/erro/cancelada
-- liberam uma nova).
CREATE UNIQUE INDEX notas_fiscais_comanda_ativa_key ON notas_fiscais (salao_id, comanda_id, tipo, codigo_tributacao_nacional)
  WHERE comanda_id IS NOT NULL AND status NOT IN ('rejeitada', 'erro', 'cancelada');

-- Eventos sobre notas (cancelamento por ora), com o XML enviado e o devolvido.
CREATE TABLE eventos_fiscais (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  nota_fiscal_id integer NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('cancelamento')),
  status text NOT NULL CHECK (status IN ('registrado', 'rejeitado')),
  codigo_motivo text,
  motivo text,
  resposta text,
  xml_enviado text,
  xml_retorno text,
  usuario_id integer,
  criado_em timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (nota_fiscal_id, salao_id) REFERENCES notas_fiscais (id, salao_id)
);
ALTER TABLE eventos_fiscais ENABLE ROW LEVEL SECURITY;
ALTER TABLE eventos_fiscais FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON eventos_fiscais
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

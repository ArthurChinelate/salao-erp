-- Uma NFS-e viva por comanda e código de serviço *em cada ambiente*: a nota de
-- teste (homologação) não impede emitir a nota real (produção) da mesma comanda.
DROP INDEX IF EXISTS notas_fiscais_comanda_ativa_key;
CREATE UNIQUE INDEX notas_fiscais_comanda_ativa_key ON notas_fiscais (salao_id, comanda_id, tipo, ambiente, codigo_tributacao_nacional)
  WHERE comanda_id IS NOT NULL AND status NOT IN ('rejeitada', 'erro', 'cancelada');

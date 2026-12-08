-- Módulo 4 "Atenção agora": "profissional que relatou atraso". The alertas
-- table already existed for this (see 0001), but nothing could write to it
-- and the dashboard never read it. A delay report needs to know *which*
-- profissional and by how much, so the dashboard can name them and a
-- re-report can replace the previous one instead of stacking. Both nullable:
-- other alerta tipos (and pre-existing seed rows) don't have them.
ALTER TABLE alertas ADD COLUMN profissional_id integer;
ALTER TABLE alertas ADD CONSTRAINT alertas_profissional_fk
  FOREIGN KEY (profissional_id, salao_id) REFERENCES profissionais (id, salao_id);
ALTER TABLE alertas ADD COLUMN minutos_atraso integer CHECK (minutos_atraso > 0);
ALTER TABLE alertas ADD COLUMN criado_por integer REFERENCES usuarios(id);

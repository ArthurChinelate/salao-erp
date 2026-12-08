-- Per-profissional weekly working hours. A profissional with no rows
-- here simply follows the salão's horarios_funcionamento (so this
-- migration needs no backfill and changes nothing for existing
-- tenants). Once they save a schedule there's one row per dia_semana;
-- the hours they're actually bookable are the intersection of their
-- own window and the salão's opening hours.
CREATE TABLE horarios_profissionais (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  profissional_id integer NOT NULL,
  dia_semana smallint NOT NULL CHECK (dia_semana BETWEEN 0 AND 6), -- 0 = domingo
  trabalha boolean NOT NULL DEFAULT true,
  inicio time,
  fim time,
  UNIQUE (profissional_id, dia_semana),
  FOREIGN KEY (profissional_id, salao_id) REFERENCES profissionais (id, salao_id),
  CHECK (NOT trabalha OR (inicio IS NOT NULL AND fim IS NOT NULL AND inicio < fim))
);
ALTER TABLE horarios_profissionais ENABLE ROW LEVEL SECURITY;
ALTER TABLE horarios_profissionais FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON horarios_profissionais
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

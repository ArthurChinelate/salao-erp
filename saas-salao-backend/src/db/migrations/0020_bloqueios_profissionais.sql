-- Horários fechados: stretches of a profissional's working hours they close
-- to bookings, e.g. lunch every terça 12:00–14:00, or one afternoon off.
-- Either recurring weekly (dia_semana set, data null) or for one date only
-- (data set, dia_semana null). Every booking path subtracts them: the
-- Agenda's slot picker and manual create/remarcar (hard-blocked), online
-- booking, the public 3-month Agenda and the WhatsApp bot.
CREATE TABLE bloqueios_profissionais (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  profissional_id integer NOT NULL,
  dia_semana smallint CHECK (dia_semana BETWEEN 0 AND 6), -- 0 = domingo
  data date,
  inicio time NOT NULL,
  fim time NOT NULL,
  motivo text,
  criado_em timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (profissional_id, salao_id) REFERENCES profissionais (id, salao_id),
  CHECK ((dia_semana IS NULL) <> (data IS NULL)),
  CHECK (inicio < fim)
);
CREATE INDEX bloqueios_profissionais_profissional ON bloqueios_profissionais (profissional_id);
ALTER TABLE bloqueios_profissionais ENABLE ROW LEVEL SECURITY;
ALTER TABLE bloqueios_profissionais FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON bloqueios_profissionais
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

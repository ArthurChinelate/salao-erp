-- Real per-salão business hours, replacing the hardcoded
-- 09:00-19:00/domingo-fechado placeholder used by getDisponibilidade
-- and the Agenda grid (módulo 10's own "domingo FECHADO" example).
CREATE TABLE horarios_funcionamento (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  dia_semana smallint NOT NULL CHECK (dia_semana BETWEEN 0 AND 6), -- 0 = domingo
  aberto boolean NOT NULL DEFAULT true,
  abertura time,
  fechamento time,
  UNIQUE (salao_id, dia_semana)
);
ALTER TABLE horarios_funcionamento ENABLE ROW LEVEL SECURITY;
ALTER TABLE horarios_funcionamento FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON horarios_funcionamento
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Backfill every existing salão with the old hardcoded defaults so
-- this migration doesn't change behavior for tenants that already
-- exist; new tenants (via seed.ts) insert their own rows instead.
-- FORCE ROW LEVEL SECURITY applies even to the migration role, so the
-- insert's WITH CHECK needs app.current_tenant_id set per salão —
-- looped via set_config, same mechanism queryWithTenant uses at runtime.
DO $$
DECLARE
  s RECORD;
BEGIN
  FOR s IN SELECT id FROM saloes LOOP
    PERFORM set_config('app.current_tenant_id', s.id::text, true);
    INSERT INTO horarios_funcionamento (salao_id, dia_semana, aberto, abertura, fechamento)
    SELECT s.id, dia.n, dia.n != 0, '09:00', '19:00'
    FROM generate_series(0, 6) AS dia(n);
  END LOOP;
END $$;

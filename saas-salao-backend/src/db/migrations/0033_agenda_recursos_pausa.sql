-- ERP · Motor de agendamento: recursos físicos e tempo de pausa.
--
-- Recursos físicos (salas de estética, lavatórios, cadeiras, macas). Um
-- serviço pode exigir um TIPO de recurso; ao agendar, o sistema aloca um
-- recurso livre desse tipo durante todo o atendimento. Dois atendimentos
-- nunca ocupam o mesmo recurso ao mesmo tempo (gatilho abaixo, sob trava).
CREATE TABLE recursos (
  id serial PRIMARY KEY,
  salao_id integer NOT NULL REFERENCES saloes(id),
  nome text NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('sala', 'lavatorio', 'cadeira', 'maca', 'outro')),
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, salao_id)
);
ALTER TABLE recursos ENABLE ROW LEVEL SECURITY;
ALTER TABLE recursos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON recursos
  USING (salao_id = current_setting('app.current_tenant_id', true)::integer)
  WITH CHECK (salao_id = current_setting('app.current_tenant_id', true)::integer);

-- Tempo de pausa (ex.: ação da tintura): começa pausa_inicio_minutos depois
-- do início e dura pausa_duracao_minutos. Durante a pausa o profissional
-- fica livre para outro cliente; o cliente (e o recurso) continuam ocupados.
ALTER TABLE servicos
  ADD COLUMN recurso_tipo text CHECK (recurso_tipo IN ('sala', 'lavatorio', 'cadeira', 'maca', 'outro')),
  ADD COLUMN pausa_inicio_minutos integer CHECK (pausa_inicio_minutos > 0),
  ADD COLUMN pausa_duracao_minutos integer CHECK (pausa_duracao_minutos > 0),
  ADD CONSTRAINT servicos_pausa_completa CHECK ((pausa_inicio_minutos IS NULL) = (pausa_duracao_minutos IS NULL));

ALTER TABLE agendamentos
  ADD COLUMN recurso_id integer,
  ADD COLUMN pausa_inicio timestamptz,
  ADD COLUMN pausa_fim timestamptz,
  ADD CONSTRAINT agendamentos_recurso_fk FOREIGN KEY (recurso_id, salao_id) REFERENCES recursos (id, salao_id),
  ADD CONSTRAINT agendamentos_pausa_dentro CHECK (
    (pausa_inicio IS NULL AND pausa_fim IS NULL) OR
    (pausa_inicio > inicio AND pausa_fim > pausa_inicio AND pausa_fim < fim)
  );
CREATE INDEX idx_agendamentos_salao_recurso_inicio ON agendamentos (salao_id, recurso_id, inicio);

-- Preenche a pausa e aloca o recurso em todo INSERT/remarcação, venha de
-- onde vier (agenda, autoatendimento, bot). A pausa só entra quando cabe
-- inteira antes do fim. A alocação trava por salão+tipo (advisory lock da
-- transação), então dois agendamentos simultâneos não pegam o mesmo recurso.
CREATE FUNCTION agendamentos_pausa_recurso() RETURNS trigger AS $$
DECLARE
  s record;
  livre integer;
  remarcou boolean;
BEGIN
  remarcou := TG_OP = 'INSERT' OR NEW.inicio IS DISTINCT FROM OLD.inicio OR NEW.fim IS DISTINCT FROM OLD.fim
    OR NEW.servico_id IS DISTINCT FROM OLD.servico_id OR (NEW.status <> 'cancelado' AND OLD.status = 'cancelado');
  IF NOT remarcou THEN
    RETURN NEW;
  END IF;

  SELECT recurso_tipo, pausa_inicio_minutos, pausa_duracao_minutos INTO s FROM servicos WHERE id = NEW.servico_id;

  IF s.pausa_inicio_minutos IS NOT NULL
     AND NEW.inicio + make_interval(mins => s.pausa_inicio_minutos + s.pausa_duracao_minutos) < NEW.fim THEN
    NEW.pausa_inicio := NEW.inicio + make_interval(mins => s.pausa_inicio_minutos);
    NEW.pausa_fim := NEW.pausa_inicio + make_interval(mins => s.pausa_duracao_minutos);
  ELSE
    NEW.pausa_inicio := NULL;
    NEW.pausa_fim := NULL;
  END IF;

  IF NEW.status = 'cancelado' THEN
    RETURN NEW;
  END IF;

  IF NEW.recurso_id IS NOT NULL AND TG_OP = 'UPDATE' AND NEW.recurso_id = OLD.recurso_id AND s.recurso_tipo IS NULL THEN
    NEW.recurso_id := NULL;
  END IF;

  IF s.recurso_tipo IS NULL AND NEW.recurso_id IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('recurso:' || NEW.salao_id || ':' || COALESCE(s.recurso_tipo, 'x')));

  -- Recurso escolhido à mão: só confere se está livre.
  IF NEW.recurso_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM agendamentos a
      WHERE a.recurso_id = NEW.recurso_id AND a.status <> 'cancelado' AND a.id <> NEW.id
        AND a.inicio < NEW.fim AND NEW.inicio < a.fim
    ) THEN
      -- Mantém o recurso atual se for remarcação e ele colidir: tenta outro abaixo.
      IF s.recurso_tipo IS NULL THEN
        RAISE EXCEPTION 'RECURSO_OCUPADO: o recurso escolhido já está ocupado nesse horário.' USING ERRCODE = 'P0001';
      END IF;
      NEW.recurso_id := NULL;
    ELSE
      RETURN NEW;
    END IF;
  END IF;

  SELECT r.id INTO livre FROM recursos r
  WHERE r.tipo = s.recurso_tipo AND r.ativo
    AND NOT EXISTS (
      SELECT 1 FROM agendamentos a
      WHERE a.recurso_id = r.id AND a.status <> 'cancelado' AND a.id <> NEW.id
        AND a.inicio < NEW.fim AND NEW.inicio < a.fim
    )
  ORDER BY r.id LIMIT 1;

  IF livre IS NULL THEN
    RAISE EXCEPTION 'RECURSO_OCUPADO: nenhum recurso do tipo % está livre nesse horário.', s.recurso_tipo USING ERRCODE = 'P0001';
  END IF;
  NEW.recurso_id := livre;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER agendamentos_pausa_recurso
  BEFORE INSERT OR UPDATE ON agendamentos
  FOR EACH ROW EXECUTE FUNCTION agendamentos_pausa_recurso();

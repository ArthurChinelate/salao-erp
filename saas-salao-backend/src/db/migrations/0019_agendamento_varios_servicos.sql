-- Several serviços in one atendimento: the Agenda books them as back-to-back
-- agendamentos (one per serviço, same cliente and profissional) that share
-- grupo_id = the first one's id. A single-serviço agendamento keeps it null.
-- The comanda opened from any of them pre-fills every serviço of the grupo,
-- and fechar concludes them all.
ALTER TABLE agendamentos ADD COLUMN grupo_id integer;
ALTER TABLE agendamentos
  ADD CONSTRAINT agendamentos_grupo_fk FOREIGN KEY (grupo_id, salao_id) REFERENCES agendamentos (id, salao_id);
CREATE INDEX idx_agendamentos_salao_grupo ON agendamentos (salao_id, grupo_id) WHERE grupo_id IS NOT NULL;

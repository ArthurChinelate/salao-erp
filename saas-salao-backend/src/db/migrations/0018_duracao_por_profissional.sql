-- Each profissional can take their own time for a serviço: a non-null
-- servicos_profissionais.duracao_minutos overrides servicos.duracao_minutos
-- for that pairing (slots, agendamento fim). null = the serviço's default.
ALTER TABLE servicos_profissionais
  ADD COLUMN duracao_minutos integer CHECK (duracao_minutos > 0);

-- Whether the profissional may edit their own durations under "Meus
-- horários". The gestor can always edit them, from Configurações.
ALTER TABLE profissionais
  ADD COLUMN pode_editar_duracoes boolean NOT NULL DEFAULT false;

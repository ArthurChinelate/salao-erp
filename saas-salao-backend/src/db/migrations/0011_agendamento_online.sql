-- Clients can book from the public salão page (/s/:slug, "Agendar online").
-- Those agendamentos are marked origem = 'online' so the Agenda can tell
-- them apart from the recepção's and the WhatsApp bot's.
ALTER TABLE agendamentos DROP CONSTRAINT IF EXISTS agendamentos_origem_check;
ALTER TABLE agendamentos ADD CONSTRAINT agendamentos_origem_check
  CHECK (origem IN ('bot', 'recepcao', 'online'));

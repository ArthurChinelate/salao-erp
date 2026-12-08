-- Agendamentos the recepção/gestor books by hand in the dashboard for a
-- client who asked over WhatsApp (outside the bot, or after a handoff).
-- They get origem = 'whatsapp' so they can be told apart from the bot's
-- own bookings ('bot', counted by the Dashboard's "criados pelo bot") and
-- from walk-in/phone bookings ('recepcao').
ALTER TABLE agendamentos DROP CONSTRAINT IF EXISTS agendamentos_origem_check;
ALTER TABLE agendamentos ADD CONSTRAINT agendamentos_origem_check
  CHECK (origem IN ('bot', 'recepcao', 'online', 'whatsapp'));

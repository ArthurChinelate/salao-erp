-- Whether the profissional may book agendamentos in their own agenda
-- (only for themselves, never for someone else). Set by the gestor in
-- Configurações → Equipe. Off by default: bookings stay with gestor/recepção.
ALTER TABLE profissionais
  ADD COLUMN pode_agendar boolean NOT NULL DEFAULT false;

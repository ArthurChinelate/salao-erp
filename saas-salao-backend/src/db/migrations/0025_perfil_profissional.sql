-- Each profissional's public profile on the salão's page (/s/:slug and
-- their own /s/:slug/profissionais/<nome>): an Instagram handle (bare, no
-- @ or URL) shown as a button, and a short bio. Edited by the profissional
-- (Meus horários) or the gestor (Horários → Equipe).
ALTER TABLE profissionais
  ADD COLUMN instagram text CHECK (instagram ~ '^[A-Za-z0-9._]{1,30}$'),
  ADD COLUMN bio text CHECK (char_length(bio) <= 500);

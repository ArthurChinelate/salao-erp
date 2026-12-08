-- "Remover profissional" (gestor only). A profissional with history
-- (agendamentos, comanda itens, comissões, alertas) can't be deleted without
-- breaking the receita, comissões and client history built on it, so they
-- are archived instead: removido_em is set on both the usuario and the
-- profissionais row, the login stops working, and they disappear from Equipe,
-- the Agenda and every booking path, while old records still show their name.
-- One with no history is deleted for real.
ALTER TABLE usuarios ADD COLUMN removido_em timestamptz;
ALTER TABLE profissionais ADD COLUMN removido_em timestamptz;

-- An archived usuario keeps its e-mail (the records still point at it), but
-- the salão must be able to add the same person back later, so e-mails only
-- have to be unique among usuarios that weren't removed. Login reads only
-- those (authController).
ALTER TABLE usuarios DROP CONSTRAINT usuarios_email_key;
CREATE UNIQUE INDEX usuarios_email_ativo_key ON usuarios (email) WHERE removido_em IS NULL;

-- Promoção da página pública (ex: Black Friday). The gestor writes a short
-- título and texto in Configurações and switches it on; while active (and
-- before promocao_ate, when set) the /s/:slug page opens with a small alert
-- in the corner that leads to the promoção's own section on the page.
-- Informational only: it never changes a serviço's price.
ALTER TABLE saloes ADD COLUMN promocao_ativa boolean NOT NULL DEFAULT false;
ALTER TABLE saloes ADD COLUMN promocao_titulo text;
ALTER TABLE saloes ADD COLUMN promocao_texto text;
ALTER TABLE saloes ADD COLUMN promocao_ate date;

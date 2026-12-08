-- Public no-login salão page (/s/:slug, req. módulo 14): a unique URL
-- slug per salão, the contact/presentation fields the page shows, and
-- the gestor's publish + price-display choices. saloes has no RLS (see
-- 0001_init.sql), so these are plain ALTERs.
ALTER TABLE saloes ADD COLUMN IF NOT EXISTS slug text;
ALTER TABLE saloes ADD COLUMN IF NOT EXISTS descricao text;
ALTER TABLE saloes ADD COLUMN IF NOT EXISTS telefone text;
ALTER TABLE saloes ADD COLUMN IF NOT EXISTS endereco text;
ALTER TABLE saloes ADD COLUMN IF NOT EXISTS instagram text;
-- The page starts unpublished; the gestor turns it on in Configurações.
ALTER TABLE saloes ADD COLUMN IF NOT EXISTS pagina_publicada boolean NOT NULL DEFAULT false;
ALTER TABLE saloes ADD COLUMN IF NOT EXISTS exibicao_precos text NOT NULL DEFAULT 'exibir'
  CHECK (exibicao_precos IN ('exibir', 'a_partir_de', 'ocultar'));

-- "Salão Bella Vista" -> "salao-bella-vista". Accents are folded with
-- translate() rather than the unaccent extension, which the app role
-- can't CREATE EXTENSION for.
CREATE OR REPLACE FUNCTION salao_slugify(nome text) RETURNS text AS $$
  SELECT coalesce(
    nullif(
      trim(BOTH '-' FROM regexp_replace(
        translate(lower(coalesce(nome, '')), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn'),
        '[^a-z0-9]+', '-', 'g'
      )),
      ''
    ),
    'salao'
  );
$$ LANGUAGE sql IMMUTABLE;

-- First free slug for a base: "studio-bella", then "studio-bella-2",
-- "-3", ... (req. módulo 14's own example).
CREATE OR REPLACE FUNCTION salao_slug_livre(base text) RETURNS text AS $$
DECLARE
  candidato text := base;
  n integer := 1;
BEGIN
  WHILE EXISTS (SELECT 1 FROM saloes WHERE slug = candidato) LOOP
    n := n + 1;
    candidato := base || '-' || n;
  END LOOP;
  RETURN candidato;
END;
$$ LANGUAGE plpgsql;

-- Fills slug on insert when the caller didn't give one, so signup,
-- seed.ts and the test helpers keep inserting just (nome). Two
-- concurrent signups racing for the same free slug hit the UNIQUE
-- constraint below and fail rather than silently sharing a slug.
CREATE OR REPLACE FUNCTION saloes_preencher_slug() RETURNS trigger AS $$
BEGIN
  IF NEW.slug IS NULL OR NEW.slug = '' THEN
    NEW.slug := salao_slug_livre(salao_slugify(NEW.nome));
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER saloes_preencher_slug
  BEFORE INSERT ON saloes
  FOR EACH ROW EXECUTE FUNCTION saloes_preencher_slug();

-- Backfill existing salões in id order, so the oldest keeps the bare
-- slug and later duplicates get "-2", "-3", ...
DO $$
DECLARE
  s RECORD;
BEGIN
  FOR s IN SELECT id, nome FROM saloes WHERE slug IS NULL ORDER BY id LOOP
    UPDATE saloes SET slug = salao_slug_livre(salao_slugify(s.nome)) WHERE id = s.id;
  END LOOP;
END $$;

ALTER TABLE saloes ALTER COLUMN slug SET NOT NULL;
ALTER TABLE saloes ADD CONSTRAINT saloes_slug_unique UNIQUE (slug);

-- White-label branding (req. §1: "logotipo do salão (White-Label)").
-- saloes has no RLS (login needs a pre-tenant-context email lookup),
-- so this is a plain ALTER, no tenant-context dance needed.
ALTER TABLE saloes ADD COLUMN IF NOT EXISTS logo_url text;

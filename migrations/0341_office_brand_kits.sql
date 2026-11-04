-- Brand kits overlay any Office theme. Logo bytes stay in the attachment
-- store; this row is the pin. Applying a kit copies colors and fonts into the
-- document, so revoking the kit does not rewrite documents already created.
CREATE TABLE office_brand_kits (
  id text PRIMARY KEY,
  tenant_id text NOT NULL CHECK (length(tenant_id) BETWEEN 1 AND 128),
  key text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_.-]{0,127}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  colors text NOT NULL DEFAULT '{}',
  fonts text NOT NULL DEFAULT '{}',
  logo_artifact_id text,
  logo_digest text,
  manifest_status text NOT NULL CHECK (manifest_status IN ('pending', 'confirmed')),
  revoked integer NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1)),
  created_by text NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  UNIQUE (tenant_id, key)
);

-- keeco-independent-migration
-- Catalog policy is independent of each person's saved model preference.
CREATE TABLE model_catalog_defaults (
  tenant_id text PRIMARY KEY REFERENCES identity_tenants(id),
  model_catalog_id text NOT NULL REFERENCES models(id),
  updated_by text REFERENCES identity_users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

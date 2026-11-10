-- keeco-independent-migration
-- A designation references the catalog. Model grants and provider credentials stay there.
CREATE TABLE enterprise_speech_model_bindings (
  tenant_id text PRIMARY KEY REFERENCES identity_tenants(id),
  model_catalog_id text NOT NULL REFERENCES models(id) ON DELETE CASCADE
);

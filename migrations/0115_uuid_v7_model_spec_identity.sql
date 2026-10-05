-- The model name is an idempotency/business key, not the entity ID.
CREATE UNIQUE INDEX model_specs_tenant_base_name_unique
  ON model_specs (tenant_id, base_model_name);

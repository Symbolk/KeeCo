-- Historical runs keep their existing bindings/default semantics unchanged.
ALTER TABLE collaboration_runs ADD COLUMN model_selection jsonb;
ALTER TABLE collaboration_runs ADD CONSTRAINT collaboration_model_selection_shape CHECK (
  model_selection IS NULL OR (
    jsonb_typeof(model_selection) = 'object'
    AND jsonb_typeof(model_selection->'identifier') = 'string'
    AND length(model_selection->>'identifier') BETWEEN 1 AND 256
    AND jsonb_typeof(model_selection->'expected') = 'object'
    AND jsonb_typeof(model_selection->'expected'->'modelCatalogId') = 'string'
    AND length(model_selection->'expected'->>'modelCatalogId') > 0
    AND (model_selection->'expected'->>'semanticDigest') ~ '^sha256:[a-f0-9]{64}$'
  ) IS TRUE
);

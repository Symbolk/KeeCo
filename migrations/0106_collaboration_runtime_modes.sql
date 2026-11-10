ALTER TABLE collaboration_runs ADD COLUMN runtime_mode jsonb;

ALTER TABLE collaboration_runs
  ADD CONSTRAINT collaboration_runtime_mode_shape CHECK (
    runtime_mode IS NULL OR (
      jsonb_typeof(runtime_mode) = 'object'
      AND jsonb_typeof(runtime_mode->'key') = 'string'
      AND jsonb_typeof(runtime_mode->'packageKey') = 'string'
      AND jsonb_typeof(runtime_mode->'revision') = 'string'
      AND length(runtime_mode->>'key') > 0
      AND length(runtime_mode->>'packageKey') > 0
      AND runtime_mode->>'revision' ~ '^sha256:[0-9a-f]{64}$'
    )
  );

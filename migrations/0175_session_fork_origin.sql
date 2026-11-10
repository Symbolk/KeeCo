ALTER TABLE sessions ADD COLUMN IF NOT EXISTS fork_origin JSONB;
-- Explicit immutable lineage and minimal adopted context. No copied live state.

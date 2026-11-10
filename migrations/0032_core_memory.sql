-- P16 batch 2: core-memory documents on their owning aggregates, ported from
-- the legacy migration 0286_core_entity_memories.sql. The core_memory_patch
-- CAS function and the jsonb contract checks are byte-aligned with the legacy
-- shape; the storage targets follow this platform's actual tables:
--   identity_tenants   — new minimal tenant anchor (the legacy tenants table
--                        does not exist here yet); the repository seeds the
--                        configured tenant row lazily on first access
--   identity_users     — replaces legacy `users` (no deleted flag here)
--   agents             — same name as legacy (no deleted flag here)
--   collaborations     — same name as legacy (no deleted/version here)
-- Team memory is intentionally absent: this platform has no teams concept, so
-- the team layer reports an empty document set (documented deviation).

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

CREATE FUNCTION core_memory_patch(
  document jsonb,
  section text,
  next_text text,
  expected_revision bigint,
  updated_at text
) RETURNS jsonb
LANGUAGE sql
IMMUTABLE
STRICT
SET search_path = pg_catalog, public
AS $$
  SELECT jsonb_set(
    jsonb_set(
      jsonb_set(document,ARRAY[section],to_jsonb(next_text),true),
      '{revision}',to_jsonb(expected_revision+1),true
    ),
    '{updatedAt}',to_jsonb(updated_at),true
  )
$$;

-- The five collaboration memory layers live with their owning aggregates.
-- `revision` is a per-document CAS token; `updatedAt` is added on first write.
-- Unknown object keys remain available for future typed memory metadata, while
-- the stable text/private contract is enforced at the database boundary.
CREATE TABLE IF NOT EXISTS identity_tenants (
    id text PRIMARY KEY,
    name text NOT NULL DEFAULT '',
    memory jsonb NOT NULL DEFAULT '{"text":"","revision":1}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE identity_users
  ADD COLUMN memory jsonb NOT NULL DEFAULT '{"text":"","private":"","revision":1}'::jsonb;
ALTER TABLE agents
  ADD COLUMN memory jsonb NOT NULL DEFAULT '{"text":"","revision":1}'::jsonb;
ALTER TABLE collaborations
  ADD COLUMN memory jsonb NOT NULL DEFAULT '{"text":"","revision":1}'::jsonb;

ALTER TABLE identity_tenants
  ADD CONSTRAINT identity_tenants_memory_contract_check CHECK (
    jsonb_typeof(memory)='object'
    AND memory ? 'text'
    AND jsonb_typeof(memory->'text')='string'
    AND char_length(memory->>'text')<=131072
    AND memory ? 'revision'
    AND jsonb_typeof(memory->'revision')='number'
    AND (memory->>'revision') ~ '^[1-9][0-9]*$'
    AND (NOT (memory ? 'updatedAt') OR jsonb_typeof(memory->'updatedAt')='string')
  );
ALTER TABLE identity_users
  ADD CONSTRAINT identity_users_memory_contract_check CHECK (
    jsonb_typeof(memory)='object'
    AND memory ? 'text'
    AND jsonb_typeof(memory->'text')='string'
    AND char_length(memory->>'text')<=131072
    AND memory ? 'private'
    AND jsonb_typeof(memory->'private')='string'
    AND char_length(memory->>'private')<=131072
    AND memory ? 'revision'
    AND jsonb_typeof(memory->'revision')='number'
    AND (memory->>'revision') ~ '^[1-9][0-9]*$'
    AND (NOT (memory ? 'updatedAt') OR jsonb_typeof(memory->'updatedAt')='string')
  );
ALTER TABLE agents
  ADD CONSTRAINT agents_memory_contract_check CHECK (
    jsonb_typeof(memory)='object'
    AND memory ? 'text'
    AND jsonb_typeof(memory->'text')='string'
    AND char_length(memory->>'text')<=131072
    AND memory ? 'revision'
    AND jsonb_typeof(memory->'revision')='number'
    AND (memory->>'revision') ~ '^[1-9][0-9]*$'
    AND (NOT (memory ? 'updatedAt') OR jsonb_typeof(memory->'updatedAt')='string')
  );
ALTER TABLE collaborations
  ADD CONSTRAINT collaborations_memory_contract_check CHECK (
    jsonb_typeof(memory)='object'
    AND memory ? 'text'
    AND jsonb_typeof(memory->'text')='string'
    AND char_length(memory->>'text')<=131072
    AND memory ? 'revision'
    AND jsonb_typeof(memory->'revision')='number'
    AND (memory->>'revision') ~ '^[1-9][0-9]*$'
    AND (NOT (memory ? 'updatedAt') OR jsonb_typeof(memory->'updatedAt')='string')
  );

COMMIT;

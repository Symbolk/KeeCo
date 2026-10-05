-- 0167_session_resources_surfaces_delivery.sql
-- US09 resources / surfaces / delivery (runtime/UNIFIED-SESSION-CONTRACTS.md
-- §8/§12): the session owns RELATIONS, the surface protocol and delivery
-- manifests — bytes and document bodies stay in the artifacts/document
-- authorities and are only referenced by (resource_id, version_ref).
--
-- Four distinct resource lifecycles (message_reference / working_set /
-- execution_read / artifact_delivery) share one link table; unbinding sets
-- unlinked_at and never rewrites history. Validation states are per fixed
-- version and flip to 'stale' (not deleted) when a validated dependency is
-- superseded. Surfaces are whitelisted-schema rows with admitted action
-- tokens; one token = one idempotent action, and a revision mismatch is a
-- conflict that PRESERVES the caller's draft. Delivery manifests pin
-- immutable versions; receipts are per target and 'unknown' stays unknown.

-- 0164 already owns the resource, surface and manifest tables. Evolve those
-- tables in place; CREATE TABLE IF NOT EXISTS cannot change their columns.
ALTER TABLE session_surfaces ADD COLUMN IF NOT EXISTS actions jsonb NOT NULL DEFAULT '[]'::jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS session_surfaces_global_id ON session_surfaces (surface_id);
ALTER TABLE session_delivery_manifests
  ADD COLUMN IF NOT EXISTS approved_by text,
  ADD COLUMN IF NOT EXISTS executing_targets text[] NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS artifact_validations (
  tenant_id text NOT NULL,
  session_id text NOT NULL REFERENCES sessions (id),
  resource_id text NOT NULL,
  version_ref text NOT NULL,
  state text NOT NULL CHECK (state IN ('unverified', 'verified', 'stale', 'failed')),
  /** Dependency snapshot at verification time: refs + digests. */
  validated_against jsonb NOT NULL DEFAULT '[]'::jsonb,
  failure text,
  validated_by text NOT NULL,
  validated_at timestamptz NOT NULL,
  PRIMARY KEY (session_id, resource_id, version_ref)
);

CREATE TABLE IF NOT EXISTS surface_action_executions (
  action_token text PRIMARY KEY,
  tenant_id text NOT NULL,
  session_id text NOT NULL,
  surface_id text NOT NULL REFERENCES session_surfaces (surface_id),
  action_key text NOT NULL,
  /** The caller's staged params — kept on conflict for resubmission. */
  draft_params jsonb,
  base_data_revision integer NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('accepted', 'duplicate', 'conflict', 'rejected')),
  input_ref text,
  executed_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS surface_action_executions_surface_idx
  ON surface_action_executions (surface_id, executed_at);


-- N5: PostgreSQL authority for the cloud sync selection (explicit resource scope).
-- Landed by A01 from the ruling .local/edge-cloud-agents/acceptance-evidence/
-- 2026-10-18/a01-ruling-a03-n5-ec06b.md (§二.2, frozen text). packages/plugins
-- sync/selection-authority-pg.ts reads and writes exactly these columns; column
-- names and the four CHECKs are contract.
--
-- Semantics (not derivable from the DDL alone):
--   * no row          -> default_all (legacy behaviour, unchanged)
--   * row, revoked_at IS NULL -> explicit selection, `revision` counts effective changes
--   * row, revoked_at NOT NULL -> revoked; a later write clears revoked_at and bumps revision
--   * `{resourceIds: []}` is an explicit "nothing" and never means default_all
--   * physical row deletion is not part of the contract (soft delete only)
--   * updated_at is stamped by the DB clock; writers never pass a time
--
-- resource_kind covers all five sync kinds even where a host does not mount one:
-- authorship of the selection belongs to the principal, not to the host, so an
-- unmounted kind is still readable/writable here.

CREATE TABLE sync_selection_authorities (
  tenant_id text NOT NULL,
  principal_type text NOT NULL CHECK (principal_type IN ('user','device','agent')),
  principal_id text NOT NULL,
  resource_kind text NOT NULL
    CHECK (resource_kind IN ('session','artifact','document','model-config','memory')),
  resource_ids jsonb CHECK (resource_ids IS NULL OR jsonb_typeof(resource_ids) = 'array'),
  workspace_ids jsonb CHECK (workspace_ids IS NULL OR jsonb_typeof(workspace_ids) = 'array'),
  since timestamptz,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  revoked_at bigint CHECK (revoked_at IS NULL OR revoked_at > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  PRIMARY KEY (tenant_id, principal_type, principal_id, resource_kind)
);

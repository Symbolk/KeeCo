-- P10 batch 1: plugin platform lifecycle. Two tables mirror the legacy
-- essentials without its operational sagas (those need P07/P13):
--   plugin_packages      — imported package metadata (import never executes);
--                          bundle bytes belong to P13 artifacts.
--   plugin_installations — tenant-scoped installs; enable/disable/uninstall
--                          ride desired/observed state + control_version CAS;
--                          uninstall is a tombstone, rows are never deleted.
-- Idempotency: (tenant_id, idempotency_key) unique — replay returns the
-- first operation's record.
CREATE TABLE plugin_packages (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  source_namespace text NOT NULL,
  package_key text NOT NULL,
  version text NOT NULL,
  -- sha256:<64 hex> content digest of the release metadata (P13 owns bytes).
  digest text NOT NULL,
  kind text NOT NULL,
  -- 'trusted' may activate in the API process via Cordis (P10 batch 3);
  -- 'untrusted' is import-only until P07 isolated hosting accepts it.
  trust text NOT NULL DEFAULT 'untrusted',
  manifest jsonb NOT NULL DEFAULT '{}',
  dependencies jsonb NOT NULL DEFAULT '[]',
  status text NOT NULL DEFAULT 'available',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, source_namespace, package_key, version),
  CHECK (digest ~ '^sha256:[0-9a-f]{64}$'),
  CHECK (trust IN ('trusted', 'untrusted')),
  CHECK (status IN ('available', 'withdrawn'))
);

CREATE TABLE plugin_installations (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  package_id text NOT NULL REFERENCES plugin_packages (id),
  scope_kind text NOT NULL,
  scope_id text,
  desired_state text NOT NULL DEFAULT 'disabled',
  observed_state text NOT NULL DEFAULT 'installed_disabled',
  control_version integer NOT NULL DEFAULT 1,
  idempotency_key text NOT NULL,
  activated_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key),
  CHECK (scope_kind IN ('tenant', 'workspace', 'user')),
  CHECK (desired_state IN ('enabled', 'disabled', 'uninstalled')),
  CHECK (
    observed_state IN ('installed_disabled', 'active', 'failed', 'tombstoned')
  ),
  CHECK (control_version > 0)
);
CREATE INDEX plugin_installations_tenant_idx
  ON plugin_installations (tenant_id, created_at, id);

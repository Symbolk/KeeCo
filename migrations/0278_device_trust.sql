-- EC-06b / W5-N1: PostgreSQL device-trust twin (cloud side as a delegation target).
-- Landed by A01 from A02's proposal
-- (.local/edge-cloud-agents/acceptance-evidence/2026-10-18/
--  a02-w5n1-device-trust-ddl-proposal.sql); table/constraint names are
-- contract — packages/identity/src/device-trust-pg.ts classifies 23505 by
-- constraint name, so renaming one changes a refusal mapping.
--
-- Dependency facts already in the tree (do not re-create):
--   identity_accounts(id)                        0079 + 0085/0234 columns
--   identity_login_devices(id, account_id, key_hash, ...)   0242
--   identity_device_connections(id, device_id, expires_at)  0242
--   identity_audit_log(actor_kind CHECK ...)     0040/0041/0086
--   keeco_is_uuid_v7(text)                       0112
--
-- Instant columns are timestamptz to match the host identity schema
-- (0079/0085/0242); the adapter canonicalizes to/from ISO-8601 at its
-- boundary. No epoch-ms column exists in these tables, and no existing row
-- is rewritten (the audit CHECK is widened additively).

-- ---------------------------------------------------------------------------
-- 1. Credential generations (SQLite identity domain v2 parity)
-- ---------------------------------------------------------------------------
CREATE TABLE identity_device_credential_generations (
  id text PRIMARY KEY CHECK (keeco_is_uuid_v7(id)),
  device_id text NOT NULL REFERENCES identity_login_devices(id) ON DELETE CASCADE,
  generation integer NOT NULL,
  key_hash text NOT NULL,
  issued_at timestamptz NOT NULL,
  expires_at timestamptz,
  issued_via text NOT NULL,
  retired_at timestamptz,
  CONSTRAINT identity_device_credential_generations_key_hash_key UNIQUE (key_hash),
  CONSTRAINT identity_device_credential_generations_device_generation_key
    UNIQUE (device_id, generation)
);
CREATE INDEX identity_device_credential_generations_active
  ON identity_device_credential_generations(device_id) WHERE retired_at IS NULL;

-- ---------------------------------------------------------------------------
-- 2. Pairing invitations (single-use, attempt-limited, account-bound)
-- ---------------------------------------------------------------------------
CREATE TABLE identity_pairing_invitations (
  id text PRIMARY KEY CHECK (keeco_is_uuid_v7(id)),
  account_id text NOT NULL REFERENCES identity_accounts(id) ON DELETE CASCADE,
  issuing_device_id text NOT NULL REFERENCES identity_login_devices(id),
  purpose text NOT NULL,
  code_hash text NOT NULL,
  max_attempts integer NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  consumed_device_id text REFERENCES identity_login_devices(id),
  revoked_at timestamptz,
  CONSTRAINT identity_pairing_invitations_code_hash_key UNIQUE (code_hash)
);
CREATE INDEX identity_pairing_invitations_account
  ON identity_pairing_invitations(account_id, created_at DESC);
CREATE INDEX identity_pairing_invitations_issuing_device
  ON identity_pairing_invitations(issuing_device_id);

-- ---------------------------------------------------------------------------
-- 3. Trust clock (H14: deadlines never extend; max(now, floor))
-- ---------------------------------------------------------------------------
CREATE TABLE identity_trust_clock (
  singleton smallint PRIMARY KEY CHECK (singleton = 1),
  floor timestamptz NOT NULL
);

-- ---------------------------------------------------------------------------
-- 4. Device endpoint registry (SQLite identity domain v6 parity)
--    One row per device; the read side joins device unblocked + one live
--    unretired credential generation, so a dead row never steers traffic.
-- ---------------------------------------------------------------------------
CREATE TABLE identity_device_endpoints (
  device_id text PRIMARY KEY REFERENCES identity_login_devices(id) ON DELETE CASCADE,
  base_url text NOT NULL,
  learned_at timestamptz NOT NULL,
  source text NOT NULL CHECK (source IN ('pairing','lease','operator'))
);

-- ---------------------------------------------------------------------------
-- 5. Outbound credential registry (SQLite identity domain v7 + v8 parity)
--    `device_key` holds base64(nonce||ciphertext||tag) sealed by the host
--    keyring (AES-256-GCM, AAD
--    `identity_outbound_target_credentials:v1:<scope>`); `key_key_id` is the
--    keyring slot id; NULL = legacy plaintext awaiting the audited
--    `sealLegacyOutboundCredentials()` migration. `generation` is bigint and
--    the adapter re-canonicalizes with a Number.isSafeInteger guard.
-- ---------------------------------------------------------------------------
CREATE TABLE identity_outbound_target_credentials (
  target_scope text PRIMARY KEY,
  device_key text NOT NULL,
  key_key_id text,
  generation bigint NOT NULL CHECK (generation > 0 AND generation <= 9007199254740991),
  expires_at timestamptz,
  base_url text NOT NULL,
  target_tenant_id text NOT NULL,
  learned_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

-- ---------------------------------------------------------------------------
-- 6. Device authorization cache (SQLite identity domain v4 parity)
--    Decisions are stored, never permissions; every lookup resolves the
--    credential FIRST, so rotation/revocation/merge invalidate implicitly
--    without a coherence write. `expires_at` is a hard deadline judged on
--    floored time (H14).
-- ---------------------------------------------------------------------------
CREATE TABLE identity_device_authorization_cache (
  id text PRIMARY KEY CHECK (keeco_is_uuid_v7(id)),
  device_id text NOT NULL REFERENCES identity_login_devices(id) ON DELETE CASCADE,
  scope_key text NOT NULL,
  allowed boolean NOT NULL,
  reason text NOT NULL,
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  CONSTRAINT identity_device_authorization_cache_device_scope_key
    UNIQUE (device_id, scope_key)
);
CREATE INDEX identity_device_authorization_cache_expiry
  ON identity_device_authorization_cache(expires_at);

-- ---------------------------------------------------------------------------
-- 7. Audit subject vocabulary: the outbound registry writes host-level audit
--    rows (actor_kind='host', actor_subject_id NULL) exactly as the SQLite
--    twin does. The 0086 CHECK permits only ('user','service','account');
--    this additive alteration widens it without touching any existing row.
-- ---------------------------------------------------------------------------
ALTER TABLE identity_audit_log DROP CONSTRAINT identity_audit_log_actor_kind_check;
ALTER TABLE identity_audit_log ADD CONSTRAINT identity_audit_log_actor_kind_check
  CHECK (actor_kind IN ('user','service','account','host'));

CREATE INDEX identity_audit_log_host_time_idx
  ON identity_audit_log(created_at DESC) WHERE actor_kind='host';

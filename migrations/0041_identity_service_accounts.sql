-- Forward migration 0041: tenant service accounts + governed gateway keys.
-- Promoted verbatim by root (round 19, 2026-09-19 23:10) from
-- docs/verification/P01c-schema.sql; depends on 0040. Same dry run as 0040.

-- P01c candidate schema (C1/C2/C5): tenant service accounts + governed
-- gateway keys. CANDIDATE ONLY — no migration number; root assigns numbering
-- and coordinates metadata (per the standing workspace contract).
--
-- Sources, line-faithful:
--   service accounts ......... legacy migrations 0037 + 0195 (service_accounts)
--                               adapted to this repo's identity_ namespace;
--   gateway key columns ...... legacy 0037 ALTER gateway_api_keys (service_account_id,
--                               rotation_due_at) + this repo's P01c additions
--                               (purpose, app_kind, hash_scheme);
--   writer SQL ............... packages/identity/src/service-accounts/pg.ts and
--                               packages/model-gateway/src/access/{pg,governed-pg}.ts.
--
-- Apply AFTER migrations 0001..0039 and docs/verification/P01b-schema.sql
-- (P01b-schema.sql is NOT idempotent — apply it exactly once). This file is
-- written in the same one-shot migration style; it is not idempotent either.
--
-- DELIBERATE divergences from legacy (plan §2.2):
--   * service_account_id FK is ON DELETE RESTRICT, not SET NULL — deleting an
--     account must never silently degrade a service key into a personal key;
--   * legacy gateway_api_keys carried token_ciphertext (0038); it is NOT
--     ported. Plaintext recovery for legacy keys does not exist in this
--     system: legacy rows import hash-only and authenticate by hash scheme;
--   * the four scope arrays collapse into the existing 0010 scopes jsonb
--     convention {names?, endpoints?, models?, workspaces?, ipAllowlist?}
--     (empty arrays omitted = legacy "no restriction recorded").

-- ---------------------------------------------------------------------------
-- identity_service_accounts (legacy 0037 + 0195 parity)
-- ---------------------------------------------------------------------------

CREATE TABLE identity_service_accounts (
  id text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9]{12}$'),
  tenant_id text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  -- Attribution only; never the running principal. The C1 stores enforce
  -- same-tenant + active owner via the INSERT..SELECT join on identity_users.
  owner_user_id text REFERENCES identity_users (id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  scopes jsonb NOT NULL DEFAULT '[]'::jsonb,
  endpoint_scope text[] NOT NULL DEFAULT '{}',
  model_scope text[] NOT NULL DEFAULT '{}',
  workspace_scope text[] NOT NULL DEFAULT '{}',
  ip_allowlist text[] NOT NULL DEFAULT '{}',
  -- Optimistic-concurrency counter (plan §2.1): 1 at create, +1 per update.
  revision bigint NOT NULL DEFAULT 1,
  deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Legacy 0195: natural-key uniqueness only over alive rows.
CREATE UNIQUE INDEX identity_service_accounts_tenant_name_alive_uq
  ON identity_service_accounts (tenant_id, name)
  WHERE NOT deleted;
-- Legacy 0195 surrogate uniqueness (service_accounts_tenant_id_id_uidx).
CREATE UNIQUE INDEX identity_service_accounts_tenant_id_id_uq
  ON identity_service_accounts (tenant_id, id);
-- Legacy idx_service_accounts_tenant_status.
CREATE INDEX identity_service_accounts_tenant_status_idx
  ON identity_service_accounts (tenant_id, status, created_at DESC);

-- ---------------------------------------------------------------------------
-- gateway_api_keys forward-only columns (0010 + P01c)
-- ---------------------------------------------------------------------------

ALTER TABLE gateway_api_keys
  ADD COLUMN service_account_id text
    REFERENCES identity_service_accounts (id) ON DELETE RESTRICT,
  ADD COLUMN purpose text NOT NULL DEFAULT 'general'
    CHECK (purpose IN ('general', 'coding_agent')),
  ADD COLUMN app_kind text NOT NULL DEFAULT 'api_key'
    CHECK (app_kind IN ('api_key', 'coding_agent')),
  ADD COLUMN rotation_due_at timestamptz,
  -- Long-run continuity (plan §5): the OLD key row points at the replacement
  -- minted by the same governed rotate, so a held credential reference can be
  -- verified against an explicit, same-subject non-expanding rotation chain.
  ADD COLUMN replacement_key_id text REFERENCES gateway_api_keys (id),
  ADD COLUMN hash_scheme text NOT NULL DEFAULT 'sha256-b64url'
    CHECK (hash_scheme IN ('sha256-b64url', 'legacy-sha256-hex', 'legacy-hmac-sha256-b64'));

-- ---------------------------------------------------------------------------
-- identity_audit_log forward-only columns (plan §5: actor user/service split)
-- ---------------------------------------------------------------------------
-- Management audits keep actor_user_id (kind 'user'). Machine-runtime audit
-- facts — e.g. the recoverable long-run rotation-link rejection — carry
-- actor_kind 'service' with actor_subject_id and a NULL actor_user_id: the
-- actor is the service account the runtime acts for, and no user is invented
-- to satisfy a NOT NULL that no longer applies.
ALTER TABLE identity_audit_log
  ALTER COLUMN actor_user_id DROP NOT NULL,
  ADD COLUMN actor_kind text NOT NULL DEFAULT 'user'
    CHECK (actor_kind IN ('user', 'service')),
  ADD COLUMN actor_subject_id text;
CREATE INDEX identity_audit_log_subject_idx
  ON identity_audit_log (actor_kind, actor_subject_id, created_at DESC)
  WHERE actor_kind = 'service';

-- Existing rows are P09 personal keys: defaults above already describe them
-- (unbound, general/api_key, current scheme). No UPDATE backfill required.

-- Legacy idx_gateway_api_keys_tenant_service_account.
CREATE INDEX gateway_api_keys_tenant_service_account_idx
  ON gateway_api_keys (tenant_id, service_account_id, created_at DESC);

-- Sweeper support (revokeDueRotations): past-deadline overlap keys.
CREATE INDEX gateway_api_keys_rotation_due_idx
  ON gateway_api_keys (rotation_due_at)
  WHERE status = 'active' AND NOT deleted;

-- ---------------------------------------------------------------------------
-- Legacy import mapping (dry-run notes; the import runbook is P01d+)
-- ---------------------------------------------------------------------------
-- source: legacy service_accounts
--   id, tenant_id, name, description, owner_user_id, status,
--   scopes (jsonb array, keep as-is), endpoint_scope, model_scope,
--   workspace_scope, ip_allowlist, deleted, created_at, updated_at
--   → identity_service_accounts 1:1. Ids already match the 12-char CHECK.
--   revision ← 1 (legacy has no counter; the migration re-baselines).
--
-- source: legacy gateway_api_keys
--   id, tenant_id, user_id, name, token_preview, token_hash, status,
--   expires_at, last_used_at, revoked_at, deleted, created_at, updated_at,
--   service_account_id, rotation_due_at → same-name columns;
--   hash_scheme ← CASE WHEN token_hash LIKE 'v2:%' THEN 'legacy-hmac-sha256-b64'
--                      ELSE 'legacy-sha256-hex' END
--     (verification-only; the service CAS-upgrades to sha256-b64url on first
--     successful use — legacy v2 needs the deployment pepper configured);
--   purpose ← legacy purpose ('general' | 'coding_agent' only);
--   app_kind ← 'coding_agent' WHEN purpose = 'coding_agent' ELSE 'api_key';
--   replacement_key_id ← NULL (legacy rotates hash-in-place; the forward
--     link only exists for rotations performed AFTER cutover);
--   scopes jsonb ← the legacy per-column arrays folded into ONE object:
--     names = scopes array, endpoints = endpoint_scope, models = model_scope,
--     workspaces = workspace_scope, ipAllowlist = ip_allowlist — each key
--     present only when the array is non-empty (empty = unrestricted).
--   token_ciphertext: NOT ported (see divergence note above).

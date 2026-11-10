-- Forward migration 0045: A2A protocol store (peers/tasks/associations).
-- Promoted verbatim by root (round 21, 2026-09-20 00:55) from
-- docs/verification/P25b-schema.sql; depends on 0001.

-- P25b candidate schema for the A2A protocol store (PostgreSQL).
-- CANDIDATE ONLY: no migration number is claimed and this file is NEVER
-- applied by P25b. The root integrator validates it serially against the
-- shared instance. It mirrors packages/protocol-a2a/src/pg.ts exactly:
-- every column the store reads or writes exists here, and every UNIQUE
-- constraint below is the one the store's ON CONFLICT clauses rely on.
--
-- SCHEMA PLACEMENT (review-3): the protocol tables are NOT fixed to a global
-- schema. They follow the deployment's storage-pool schema convention so two
-- deployments sharing one database never share protocol state:
--   * table names carry the `a2a_` prefix, so they cannot collide with
--     application tables in the same schema;
--   * every store reference is either UNQUALIFIED (resolved through the
--     pool's search_path — the default) or explicitly qualified by the
--     bootstrap-provided `schema` option of PgA2AProtocolStore (a validated
--     plain identifier, double-quoted in SQL);
--   * the package itself reads NO environment variable and creates NO schema.
--
-- Applying this DDL means running it with the deployment's schema first on
-- the search_path, e.g.:
--     SET search_path TO <deployment_schema>;
-- or schema-qualifying each CREATE below. Both modes resolve to the same
-- objects the store addresses.

-- Inbound: what a remote peer asked of THIS deployment, per agent endpoint.
CREATE TABLE IF NOT EXISTS a2a_inbound_intents (
  intent_id        text PRIMARY KEY,
  tenant_id        text NOT NULL,
  workspace_id     text NOT NULL,
  -- Trusted local view of the REMOTE caller: tenant/workspace/kind/subject.
  peer_key         text NOT NULL,
  message_id       text NOT NULL,
  -- v2 digest: includes agent_key, message and configuration.
  request_digest   text NOT NULL,
  -- The addressed local agent endpoint (idempotency identity component).
  agent_key        text NOT NULL,
  context_id       text NOT NULL,
  -- Stable submit key the run ledger deduplicates runs on.
  local_submit_key text NOT NULL,
  external_task_id text,
  run_id           text,
  -- pending | submitted | refused
  state            text NOT NULL,
  refusal_reason   text,
  created_at       timestamptz NOT NULL,
  updated_at       timestamptz NOT NULL,
  CONSTRAINT a2a_inbound_intents_identity UNIQUE (peer_key, message_id, agent_key)
);
CREATE INDEX IF NOT EXISTS a2a_inbound_intents_peer_key_idx ON a2a_inbound_intents (peer_key);

-- Protocol task ids this deployment handed out, mapped to real runs.
CREATE TABLE IF NOT EXISTS a2a_task_bindings (
  external_task_id     text PRIMARY KEY,
  external_context_id  text NOT NULL,
  run_id               text NOT NULL,
  tenant_id            text NOT NULL,
  workspace_id         text NOT NULL,
  -- Local subject whose authorization admitted the task: the FULL identity
  -- is kind+id+tenant+workspace (round 3) — a same-string user/service id
  -- pair is two owners, never one.
  owner_subject_id     text NOT NULL,
  -- 'user' | 'service'
  owner_subject_kind   text NOT NULL,
  agent_key            text NOT NULL,
  origin_message_id    text NOT NULL,
  origin_message_text  text,
  created_at           timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS a2a_task_bindings_owner_idx
  ON a2a_task_bindings (tenant_id, workspace_id, owner_subject_id, owner_subject_kind);

-- Outbound: what a LOCAL principal asked to send to an approved peer.
CREATE TABLE IF NOT EXISTS a2a_outbound_intents (
  intent_id         text PRIMARY KEY,
  peer_id           text NOT NULL,
  message_id        text NOT NULL,
  -- The LOCAL principal that owns this intent (the peer is only the
  -- destination). Ownership survives restart; reads/cancels/verifies are
  -- anchored to these columns and never cross them.
  tenant_id         text NOT NULL,
  workspace_id      text NOT NULL,
  owner_subject_id  text NOT NULL,
  -- 'user' | 'service'
  owner_subject_kind text NOT NULL,
  -- Canonical tenant/workspace/kind/subject string of the columns above;
  -- segments are percent-encoded before joining, so ids containing '/' can
  -- never collide two principals into one key (injective encoding).
  scope_key         text NOT NULL,
  -- v2 digest: includes scope_key, message and configuration. A different
  -- principal's identical message is NOT a digest conflict (different
  -- scope); the same principal's changed message IS.
  request_digest    text NOT NULL,
  local_submit_key  text NOT NULL,
  context_id        text NOT NULL,
  remote_task_id    text,
  -- intended | sent | observed | terminal | unknown | refused
  state             text NOT NULL,
  remote_state      text,
  remote_terminal   boolean NOT NULL DEFAULT false,
  cancel_requested  boolean NOT NULL DEFAULT false,
  -- timeout | network | stream-break | auth | remote-error
  unknown_reason    text,
  failure_detail    text,
  -- Owned exclusively by claim_outbound_send; 1 means ONE wire send ever.
  send_attempts     integer NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL,
  updated_at        timestamptz NOT NULL,
  CONSTRAINT a2a_outbound_intents_identity UNIQUE (peer_id, message_id, scope_key)
);
CREATE INDEX IF NOT EXISTS a2a_outbound_intents_scope_idx
  ON a2a_outbound_intents (peer_id, scope_key);
-- Precise anchor lookups for continuation-ownership decisions. These are
-- NOT list windows: the store's find_outbound_intents_by_remote_task /
-- _by_context scans run without LIMIT, so an authorization decision can
-- never be bypassed by pushing the real holder past a recency window.
CREATE INDEX IF NOT EXISTS a2a_outbound_intents_anchor_task_idx
  ON a2a_outbound_intents (peer_id, remote_task_id);
CREATE INDEX IF NOT EXISTS a2a_outbound_intents_anchor_context_idx
  ON a2a_outbound_intents (peer_id, context_id);

-- Approved peer cards, captured at approval time (never re-fetched).
-- credential_ref is a SEALED reference; no credential value is ever stored.
CREATE TABLE IF NOT EXISTS a2a_peer_cards (
  peer_id        text PRIMARY KEY,
  card_json      jsonb NOT NULL,
  card_version   text NOT NULL,
  credential_ref text,
  base_url       text NOT NULL,
  observed_at    timestamptz NOT NULL
);

-- Verification cursor per peer (task@state of the last observation).
CREATE TABLE IF NOT EXISTS a2a_observation_cursors (
  peer_id    text PRIMARY KEY,
  cursor     text NOT NULL,
  updated_at timestamptz NOT NULL
);

-- P25b production: APPROVED outbound peers as persistent authorization facts
-- (deliberately separate from the mutable a2a_peer_cards cache above). One
-- row per (tenant, workspace, peer): an approval is owned by a scope, never
-- global. card_json is captured at approval (never re-fetched — a remotely
-- rotated card cannot widen permissions); base_url is the approved ORIGIN
-- (wire requests are origin-pinned, redirects refused, a change is an update
-- that bumps revision); credential_ref stays a SEALED reference decrypted
-- only by a scope-aware resolver that re-verifies this very row. Revocation
-- (revoked_at set, enabled cleared) is read fresh on EVERY resolution, so it
-- takes effect on the next call with no cache window.
CREATE TABLE IF NOT EXISTS a2a_approved_peers (
  peer_id        text NOT NULL,
  tenant_id      text NOT NULL,
  workspace_id   text NOT NULL,
  card_json      jsonb NOT NULL,
  card_version   text NOT NULL,
  base_url       text NOT NULL,
  credential_ref text,
  revision       integer NOT NULL,
  enabled        boolean NOT NULL,
  revoked_at     timestamptz,
  approved_by    text NOT NULL,
  created_at     timestamptz NOT NULL,
  updated_at     timestamptz NOT NULL,
  CONSTRAINT a2a_approved_peers_identity UNIQUE (tenant_id, workspace_id, peer_id)
);
CREATE INDEX IF NOT EXISTS a2a_approved_peers_scope_idx
  ON a2a_approved_peers (tenant_id, workspace_id);

-- P25b review1: OUTBOUND peer credentials as an ENCRYPTED CONFIGURATION fact
-- (sealed_headers = SecretsBox AES-256-GCM ciphertext of the header set this
-- deployment presents TO the approved peer). Deliberately INDEPENDENT of the
-- inbound machine-credential table gateway_api_keys: that table stores
-- irreversible hashes of tokens presented TO this deployment and can never
-- provide — nor be reused as — an outbound remote-peer secret. The AAD
-- binding covers tenant/workspace/peer/origin/credential_ref/revision, so a
-- ciphertext copied across scopes, origins or a superseded revision fails
-- authentication at open time. Writes go through a narrow per-subject
-- management authority plus a live approval; rotation bumps revision under
-- an optimistic guard; revocation is terminal and read fresh on every
-- resolution (fail closed, never anonymous degradation).
CREATE TABLE IF NOT EXISTS a2a_peer_credentials (
  tenant_id        text NOT NULL,
  workspace_id     text NOT NULL,
  peer_id          text NOT NULL,
  credential_ref   text NOT NULL,
  origin           text NOT NULL,
  sealed_headers   text NOT NULL,
  sealed_by_key_id text NOT NULL,
  revision         integer NOT NULL,
  revoked_at       timestamptz,
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL,
  updated_at       timestamptz NOT NULL,
  CONSTRAINT a2a_peer_credentials_identity UNIQUE (tenant_id, workspace_id, peer_id)
);
CREATE INDEX IF NOT EXISTS a2a_peer_credentials_scope_idx
  ON a2a_peer_credentials (tenant_id, workspace_id);

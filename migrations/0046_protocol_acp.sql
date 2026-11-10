-- Forward migration 0046: ACP v1 connections/sessions/turns/permission decisions.
-- Promoted verbatim by root (round 21, 2026-09-20 00:55) from
-- docs/verification/P25c-schema.sql; depends on 0001.

-- P25c candidate DDL: ACP v1 protocol fact tables (connections, sessions,
-- turns, permission decisions).
--
-- STATUS: CANDIDATE ONLY. This file was written by the P25c package task and
-- was NOT executed against any database (the card forbids PG in this task);
-- it carries no migration number and is not part of migrations/. Codex owns
-- applying/verifying it against a real database later.
--
-- SCHEMA SCOPING (existing database.schema/pool convention, see
-- packages/storage pool options and packages/websearch/src/pg.ts):
--   * All statements below are intentionally UNQUALIFIED.
--   * PgAcpProtocolStore either qualifies every reference with its validated
--     `schema` option or resolves through the pool's `search_path`.
--   * There is deliberately NO global `acp` schema and no CREATE SCHEMA
--     here: two deployments with different schemas in one database share
--     nothing. Every table carries the `acp_` prefix so an unqualified
--     search_path never collides with application tables.
--
-- ATOMICITY (what the constraints buy, matching the memory store's critical
-- sections in packages/protocol-acp/src/store.ts):
--   * acp_turns_one_open_per_session — at most ONE non-terminal turn per
--     session ACROSS REPLICAS; a racing claim that slips past the CTA's
--     NOT EXISTS guard gets SQLSTATE 23505 on this partial unique index,
--     which the adapter maps to `busy` (SESSION_BUSY on the wire).
--   * UNIQUE (session_key, turn_seq) — two racing claims can never share a
--     sequence number; the sessions-row UPDATE mints seqs serially.
--   * UNIQUE (session_key, idempotency_key) — a business turn key is
--     unambiguous within its session; a racing duplicate insert is a real
--     conflict (the adapter surfaces it, never a silent second send).
--   * claim_outbound_send is a conditional UPDATE (send_attempts 0 -> 1):
--     exactly one replica process-wide ever sends a given outbound turn.

CREATE TABLE acp_connections (
  connection_id text PRIMARY KEY,
  role text NOT NULL,
  tenant_id text NOT NULL,
  workspace_id text NOT NULL,
  owner_subject_kind text NOT NULL,
  owner_subject_id text NOT NULL,
  peer_id text,
  transport text NOT NULL,
  state text NOT NULL,
  created_at timestamptz NOT NULL,
  closed_at timestamptz,
  peer_name text,
  peer_version text,
  peer_protocol_version integer,
  CONSTRAINT acp_connections_state CHECK (state IN ('open', 'closed')),
  CONSTRAINT acp_connections_role CHECK (role IN ('agent', 'client')),
  CONSTRAINT acp_connections_owner_kind CHECK (owner_subject_kind IN ('user', 'service'))
);
CREATE INDEX acp_connections_scope_idx ON acp_connections (tenant_id, workspace_id, state);
CREATE INDEX acp_connections_peer_idx ON acp_connections (peer_id) WHERE peer_id IS NOT NULL;

CREATE TABLE acp_sessions (
  session_key text PRIMARY KEY,
  role text NOT NULL,
  session_id text NOT NULL,
  peer_id text,
  tenant_id text NOT NULL,
  workspace_id text NOT NULL,
  owner_subject_kind text NOT NULL,
  owner_subject_id text NOT NULL,
  connection_id text NOT NULL REFERENCES acp_connections (connection_id),
  cwd text NOT NULL,
  additional_directories jsonb NOT NULL DEFAULT '[]'::jsonb,
  mcp_server_names jsonb NOT NULL DEFAULT '[]'::jsonb,
  state text NOT NULL,
  turn_seq bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  closed_at timestamptz,
  CONSTRAINT acp_sessions_state CHECK (state IN ('active', 'closed')),
  CONSTRAINT acp_sessions_role CHECK (role IN ('agent', 'client')),
  CONSTRAINT acp_sessions_owner_kind CHECK (owner_subject_kind IN ('user', 'service'))
);
CREATE INDEX acp_sessions_scope_idx
  ON acp_sessions (tenant_id, workspace_id, owner_subject_kind, owner_subject_id, state);

CREATE TABLE acp_turns (
  turn_id text PRIMARY KEY,
  session_key text NOT NULL REFERENCES acp_sessions (session_key),
  turn_seq bigint NOT NULL,
  role text NOT NULL,
  connection_id text NOT NULL REFERENCES acp_connections (connection_id),
  idempotency_key text NOT NULL,
  prompt_digest text NOT NULL,
  prompt_text text NOT NULL,
  -- E01 H1: referencesDigest of the accepted prior-run history the turn was
  -- submitted with (audit / crash-retry fact; the ledger stays the authority).
  history_digest text,
  run_id text,
  state text NOT NULL,
  stop_reason text,
  send_attempts integer NOT NULL DEFAULT 0,
  unknown_reason text,
  output_text text,
  failure_detail text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT acp_turns_state
    CHECK (state IN ('pending', 'running', 'succeeded', 'failed', 'cancelled', 'refused', 'unknown')),
  CONSTRAINT acp_turns_unknown_reason
    CHECK (unknown_reason IS NULL OR unknown_reason IN ('stream-break', 'process-exit', 'timeout')),
  CONSTRAINT acp_turns_send_attempts CHECK (send_attempts IN (0, 1)),
  CONSTRAINT acp_turns_seq UNIQUE (session_key, turn_seq),
  CONSTRAINT acp_turns_idempotency UNIQUE (session_key, idempotency_key)
);
-- ONE non-terminal turn per session, enforced ACROSS REPLICAS: a racing
-- claim that slips past the NOT EXISTS guard of PgAcpProtocolStore.claimTurn
-- gets SQLSTATE 23505 here, which the adapter maps to busy/SESSION_BUSY.
CREATE UNIQUE INDEX acp_turns_one_open_per_session
  ON acp_turns (session_key)
 WHERE state IN ('pending', 'running');
CREATE INDEX acp_turns_open_by_role_idx ON acp_turns (role, state, created_at);
CREATE INDEX acp_turns_run_idx ON acp_turns (run_id) WHERE run_id IS NOT NULL;

CREATE TABLE acp_permission_requests (
  request_id text PRIMARY KEY,
  role text NOT NULL,
  connection_id text NOT NULL REFERENCES acp_connections (connection_id),
  peer_id text NOT NULL,
  session_id text NOT NULL,
  turn_id text REFERENCES acp_turns (turn_id),
  tool_call_id text NOT NULL,
  options jsonb NOT NULL,
  outcome text NOT NULL,
  selected_option_id text,
  late boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  decided_at timestamptz,
  CONSTRAINT acp_permission_requests_outcome
    CHECK (outcome IN ('pending', 'selected', 'cancelled', 'late')),
  CONSTRAINT acp_permission_requests_late CHECK (late IN (false, true))
);
CREATE INDEX acp_permission_requests_open_idx
  ON acp_permission_requests (connection_id, outcome, created_at);
CREATE INDEX acp_permission_requests_turn_idx
  ON acp_permission_requests (turn_id) WHERE turn_id IS NOT NULL;

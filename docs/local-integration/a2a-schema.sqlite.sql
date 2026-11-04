-- A2A 协议存储（SQLite 方言）— 由迁移 0045_protocol_a2a.sql (PostgreSQL) 适配。
-- 本地（personal/local, node:sqlite）集成实测用；列名/唯一约束与 pg.ts 逐列对齐。
CREATE TABLE IF NOT EXISTS a2a_inbound_intents (
  intent_id        TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  workspace_id     TEXT NOT NULL,
  peer_key         TEXT NOT NULL,
  message_id       TEXT NOT NULL,
  request_digest   TEXT NOT NULL,
  agent_key        TEXT NOT NULL,
  context_id       TEXT NOT NULL,
  local_submit_key TEXT NOT NULL,
  external_task_id TEXT,
  run_id           TEXT,
  state            TEXT NOT NULL,
  refusal_reason   TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  CONSTRAINT a2a_inbound_intents_identity UNIQUE (peer_key, message_id, agent_key)
);
CREATE INDEX IF NOT EXISTS a2a_inbound_intents_peer_key_idx ON a2a_inbound_intents (peer_key);

CREATE TABLE IF NOT EXISTS a2a_task_bindings (
  external_task_id     TEXT PRIMARY KEY,
  external_context_id  TEXT NOT NULL,
  run_id               TEXT NOT NULL,
  tenant_id            TEXT NOT NULL,
  workspace_id         TEXT NOT NULL,
  owner_subject_id     TEXT NOT NULL,
  owner_subject_kind   TEXT NOT NULL,
  agent_key            TEXT NOT NULL,
  origin_message_id    TEXT NOT NULL,
  origin_message_text  TEXT,
  created_at           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS a2a_task_bindings_owner_idx
  ON a2a_task_bindings (tenant_id, workspace_id, owner_subject_id, owner_subject_kind);

CREATE TABLE IF NOT EXISTS a2a_outbound_intents (
  intent_id          TEXT PRIMARY KEY,
  peer_id            TEXT NOT NULL,
  message_id         TEXT NOT NULL,
  tenant_id          TEXT NOT NULL,
  workspace_id       TEXT NOT NULL,
  owner_subject_id   TEXT NOT NULL,
  owner_subject_kind TEXT NOT NULL,
  scope_key          TEXT NOT NULL,
  request_digest     TEXT NOT NULL,
  local_submit_key   TEXT NOT NULL,
  context_id         TEXT NOT NULL,
  remote_task_id     TEXT,
  state              TEXT NOT NULL,
  remote_state       TEXT,
  remote_terminal    INTEGER NOT NULL DEFAULT 0,
  cancel_requested   INTEGER NOT NULL DEFAULT 0,
  unknown_reason     TEXT,
  failure_detail     TEXT,
  send_attempts      INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  CONSTRAINT a2a_outbound_intents_identity UNIQUE (peer_id, message_id, scope_key)
);
CREATE INDEX IF NOT EXISTS a2a_outbound_intents_scope_idx
  ON a2a_outbound_intents (peer_id, scope_key);
CREATE INDEX IF NOT EXISTS a2a_outbound_intents_anchor_task_idx
  ON a2a_outbound_intents (peer_id, remote_task_id);
CREATE INDEX IF NOT EXISTS a2a_outbound_intents_anchor_context_idx
  ON a2a_outbound_intents (peer_id, context_id);

CREATE TABLE IF NOT EXISTS a2a_peer_cards (
  peer_id        TEXT PRIMARY KEY,
  card_json      TEXT NOT NULL,
  card_version   TEXT NOT NULL,
  credential_ref TEXT,
  base_url       TEXT NOT NULL,
  observed_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS a2a_observation_cursors (
  peer_id    TEXT PRIMARY KEY,
  cursor     TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS a2a_approved_peers (
  peer_id        TEXT NOT NULL,
  tenant_id      TEXT NOT NULL,
  workspace_id   TEXT NOT NULL,
  card_json      TEXT NOT NULL,
  card_version   TEXT NOT NULL,
  base_url       TEXT NOT NULL,
  credential_ref TEXT,
  revision       INTEGER NOT NULL,
  enabled        INTEGER NOT NULL,
  revoked_at     TEXT,
  approved_by    TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  CONSTRAINT a2a_approved_peers_identity UNIQUE (tenant_id, workspace_id, peer_id)
);
CREATE INDEX IF NOT EXISTS a2a_approved_peers_scope_idx
  ON a2a_approved_peers (tenant_id, workspace_id);

CREATE TABLE IF NOT EXISTS a2a_peer_credentials (
  tenant_id        TEXT NOT NULL,
  workspace_id     TEXT NOT NULL,
  peer_id          TEXT NOT NULL,
  credential_ref   TEXT NOT NULL,
  origin           TEXT NOT NULL,
  sealed_headers   TEXT NOT NULL,
  sealed_by_key_id TEXT NOT NULL,
  revision         INTEGER NOT NULL,
  revoked_at       TEXT,
  created_by       TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  CONSTRAINT a2a_peer_credentials_identity UNIQUE (tenant_id, workspace_id, peer_id)
);
CREATE INDEX IF NOT EXISTS a2a_peer_credentials_scope_idx
  ON a2a_peer_credentials (tenant_id, workspace_id);

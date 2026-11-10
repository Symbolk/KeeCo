-- WP10 remote node pairing persistence (design §14): single-use pairing
-- codes, revocable node credentials and control-plane receipt settlements.
--
-- Until this table pair the PairingAuthority kept everything in process
-- memory: an API restart silently revoked every paired node. Rows here make
-- pairing survive restarts; the plaintext credential secret NEVER lands in
-- the database — only its digest plus a SecretsBox-sealed copy the control
-- plane can open again (it must mint hello-ok proofs and command envelopes).
-- Like 0261 there are no foreign keys into identity tables: account_id is
-- the authoritative identity_accounts.id by convention, not a FK, so ledger
-- compaction and identity maintenance stay decoupled.
CREATE TABLE interaction_node_pairings (
  id text PRIMARY KEY,
  code_digest text NOT NULL UNIQUE,
  account_id text NOT NULL,
  device_id text NOT NULL,
  kinds jsonb NOT NULL,
  providers jsonb NOT NULL,
  authority_domain text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE interaction_node_credentials (
  node_id text PRIMARY KEY,
  account_id text NOT NULL,
  device_id text NOT NULL,
  kinds jsonb NOT NULL,
  providers jsonb NOT NULL,
  authority_domain text NOT NULL,
  secret_digest text NOT NULL,
  -- SecretsBox-sealed plaintext secret (AEAD under the deployment master
  -- key); opened only in process memory after hydrate().
  sealed_secret text NOT NULL,
  revoked_at timestamptz,
  revocation_reason text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX interaction_node_credentials_account_idx
  ON interaction_node_credentials (account_id);

-- Control-plane settlement memory (§14 step 5): invocations this control
-- plane already holds a settled receipt for. Survives restarts so a node's
-- reconnect-time resendSettled stream is cross-checked against durable
-- state, not just the process that happened to be alive.
CREATE TABLE interaction_node_settlements (
  authority_domain text NOT NULL,
  invocation_id text NOT NULL,
  settled_at timestamptz NOT NULL,
  PRIMARY KEY (authority_domain, invocation_id)
);

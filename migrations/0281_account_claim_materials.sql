-- G4: single-use account-claim materials issued by the cloud for the desktop
-- to present before authorizing a claimed account. Landed by A01 from the ruling
-- .local/edge-cloud-agents/acceptance-evidence/2026-10-18/a01-ruling-a02-g4-g5.md
-- (§二.2), including the 2026-10-18 column-semantics correction.
--
-- Column semantics (contract):
--   token_hash            the only stored form of the 32-byte token; the plaintext
--                         appears once in the issue response and never in logs,
--                         audits, exports or test snapshots. Never store the hash
--                         of a presented device credential here.
--   device_id             optional binding at issue time (= identity_login_devices.id,
--                         the same value as DeviceAuthorizationPrincipal.deviceId).
--                         This round writes NULL; no consumer depends on it.
--   consumed_by_device_id the device id captured atomically on first consume
--                         (= identity_login_devices.id). Idempotent replay requires
--                         the same account AND the same device and an unexpired
--                         material. Never a presented secret or its hash.
--
-- Dependency facts already in the tree (do not re-create):
--   identity_accounts(id)                          0079:3-7
--   keeco_is_uuid_v7(text)                         0112
--
-- Expiry is enforced by the reader (TTL 10 minutes by default), the column is
-- authoritative for the fact. There is no second claim store and no cross-host
-- shared ledger.

CREATE TABLE identity_account_claim_materials (
  id text PRIMARY KEY CHECK (keeco_is_uuid_v7(id)),
  account_id text NOT NULL REFERENCES identity_accounts(id),
  tenant_id text NOT NULL,
  token_hash text NOT NULL,
  attestation text NOT NULL,
  device_id text,
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  consumed_by_device_id text
);
CREATE INDEX identity_account_claim_materials_account
  ON identity_account_claim_materials(account_id, expires_at DESC);

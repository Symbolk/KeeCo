-- Verified host-local bindings for the existing authority handoff state machine.
CREATE TABLE sync_handoff_local_owners (
  transfer_id TEXT PRIMARY KEY REFERENCES sync_handoffs(transfer_id),
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  pairing_id TEXT NOT NULL,
  grant_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('source','target'))
);
CREATE INDEX sync_handoff_local_resource_owner ON sync_handoff_local_owners(tenant_id,user_id,transfer_id);
CREATE UNIQUE INDEX sync_handoffs_one_live ON sync_handoffs(tenant_id,resource_kind,resource_id)
  WHERE phase NOT IN ('completed','aborted') AND superseded_by IS NULL;
CREATE INDEX sync_handoffs_resource_authority ON sync_handoffs(resource_kind,resource_id);

CREATE TABLE document_handoff_staging (
  transfer_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  digest TEXT NOT NULL,
  snapshot TEXT NOT NULL
);

CREATE TABLE artifact_handoff_staging (
  transfer_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  artifact_id TEXT NOT NULL,
  digest TEXT NOT NULL,
  record JSONB NOT NULL,
  publication_id TEXT NOT NULL
);

CREATE TABLE memory_handoff_staging (
  transfer_id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL,
  scope_kind TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  digest TEXT NOT NULL,
  snapshot TEXT NOT NULL
);

CREATE TABLE session_handoff_staging (
  transfer_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  digest TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  membership_id TEXT NOT NULL
);


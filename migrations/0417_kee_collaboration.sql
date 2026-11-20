-- Authenticated publications into a Session. Historical authority is retained with the result.
CREATE TABLE kee_enterprise_subjects (
  subject_id text PRIMARY KEY, identity_card text NOT NULL UNIQUE, account_id text NOT NULL UNIQUE
);
CREATE TABLE kee_collaboration_receipts (
  id text PRIMARY KEY, tenant_id text NOT NULL, session_id text NOT NULL, account_id text NOT NULL,
  subject_id text NOT NULL REFERENCES kee_enterprise_subjects(subject_id), signature text NOT NULL UNIQUE,
  operation text NOT NULL CHECK(operation IN ('publish','observe')), record jsonb NOT NULL,
  mode text NOT NULL CHECK(mode IN ('self','represent-owner')), represented_user_id text,
  membership_id text, membership_revision bigint, grant_id text NOT NULL, grant_revision bigint NOT NULL,
  device_id text NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK((mode='self' AND represented_user_id IS NULL AND membership_id IS NOT NULL) OR
        (mode='represent-owner' AND represented_user_id IS NOT NULL AND membership_id IS NOT NULL)),
  FOREIGN KEY(session_id,tenant_id) REFERENCES sessions(id,tenant_id)
);
CREATE INDEX kee_collaboration_session ON kee_collaboration_receipts(tenant_id,session_id,recorded_at DESC);
CREATE INDEX kee_collaboration_owner ON kee_collaboration_receipts(account_id,recorded_at DESC);
CREATE TABLE kee_collaboration_audience (
  receipt_id text NOT NULL REFERENCES kee_collaboration_receipts(id),
  membership_id text NOT NULL, revision bigint NOT NULL, PRIMARY KEY(receipt_id,membership_id)
);

CREATE TABLE kee_observed_receipts (
  observation text NOT NULL REFERENCES kee_collaboration_receipts(id),
  publication text NOT NULL REFERENCES kee_collaboration_receipts(id),
  PRIMARY KEY(observation, publication)
);

-- Private, versioned transfer. Staged parts never replace the last complete revision.
CREATE TABLE kee_sync_streams (
  id text PRIMARY KEY, account_id text NOT NULL, subject_id text NOT NULL REFERENCES kee_enterprise_subjects(subject_id),
  grant_id text NOT NULL, grant_revision bigint NOT NULL, device_id text NOT NULL, device_generation bigint NOT NULL,
  session_id text NOT NULL REFERENCES sessions(id), source_session text NOT NULL, published_revision bigint NOT NULL DEFAULT 0,
  pending_revision bigint NOT NULL DEFAULT 0, header jsonb, title text NOT NULL DEFAULT '', updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kee_sync_account ON kee_sync_streams(account_id,session_id);
CREATE TABLE kee_sync_parts (
  stream text NOT NULL REFERENCES kee_sync_streams(id), revision bigint NOT NULL, part int NOT NULL,
  digest text NOT NULL, data text NOT NULL, PRIMARY KEY(stream,revision,part)
);

-- Account-owned source material. Existing tenant/member workbench records are
-- deliberately not copied or reclassified as personal assets.
CREATE TABLE memory_catalog_records (
  owner_account_id text NOT NULL REFERENCES identity_accounts(id) ON DELETE CASCADE,
  id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  data jsonb,
  PRIMARY KEY (owner_account_id,id),
  CHECK (data IS NULL OR (data->>'id'=id AND (data->>'revision')::integer=revision
    AND data->>'trust'='untrusted-import'))
);
-- A NULL body is a tombstone: retrying an old import cannot resurrect forgotten
-- text. Only record identity/revision survive; content digests are erased too.

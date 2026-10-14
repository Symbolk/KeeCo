-- Owner-scoped idempotency/import aliases resolve to a backend allocated UUIDv7.
-- Historical document_revisions and all references keep their original IDs.
-- An allocated alias without revision 1 is not a user-visible document; retry
-- may reuse it after a failed creation. Rollback must preserve this mapping.
CREATE TABLE document_identity_bindings (
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  alias_digest text NOT NULL CHECK (alias_digest ~ '^[0-9a-f]{64}$'),
  document_id text NOT NULL,
  allocated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, owner_user_id, alias_digest)
);

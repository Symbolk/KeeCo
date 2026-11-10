-- Human review notes belong to the document owner, independently of a browser
-- or conversation. Document revisions and proposals retain their own authority.
CREATE TABLE document_collaboration_states (
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  document_id text NOT NULL,
  revision bigint NOT NULL CHECK (revision > 0),
  state jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, owner_user_id, document_id)
);

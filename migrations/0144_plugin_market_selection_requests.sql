-- An idempotency key identifies one immutable selection command per actor.
-- Its saved response survives offer retirement and later subject rebinding.
CREATE TABLE plugin_market_selection_requests (
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  idempotency_key text NOT NULL,
  request_digest text NOT NULL,
  subject_kind text NOT NULL,
  subject_id text NOT NULL,
  selection_id text NOT NULL,
  revision_id text NOT NULL,
  digest text NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, idempotency_key),
  FOREIGN KEY (tenant_id, subject_kind, subject_id, selection_id, revision_id)
    REFERENCES plugin_market_selections
      (tenant_id, subject_kind, subject_id, selection_id, revision_id)
);

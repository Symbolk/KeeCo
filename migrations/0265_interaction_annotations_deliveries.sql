-- WP09 §10.3 step 4 support: interaction-side persistence for target
-- annotations (元素标注) and file deliveries (文件接收) — both owner-scoped
-- records bound to their source facts, never execution authorities.
--
-- Annotations record the observation/transform versions a human mark was made
-- against (design §12.3); the accepted-input pipeline (Session steer) stays
-- the only path they reach a model through. Deliveries record the owner
-- attachments a browser.files tool call actually delivered, keyed by the
-- ledger call id, so form-independent clients can list them without riding
-- the session transcript.
CREATE TABLE interaction_target_annotations (
  id text PRIMARY KEY,
  resource_id text NOT NULL REFERENCES interaction_resources(id),
  owner_account_id text NOT NULL,
  target_ref text NOT NULL,
  observation_id text NOT NULL,
  revision bigint NOT NULL,
  transform_revision bigint,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL
);
CREATE INDEX interaction_target_annotations_resource_idx
  ON interaction_target_annotations (resource_id, created_at DESC);
CREATE INDEX interaction_target_annotations_owner_idx
  ON interaction_target_annotations (owner_account_id, created_at DESC);

CREATE TABLE interaction_deliveries (
  id text PRIMARY KEY,
  -- The ledger call id of the browser.files invocation that delivered the
  -- file; the client-facing deliveryId (receiveFiles looks up by it).
  call_id text NOT NULL,
  resource_id text NOT NULL REFERENCES interaction_resources(id),
  owner_account_id text NOT NULL,
  attachment_id text NOT NULL,
  filename text NOT NULL,
  byte_size bigint NOT NULL,
  created_at timestamptz NOT NULL,
  CONSTRAINT interaction_deliveries_call UNIQUE (call_id, attachment_id)
);
CREATE INDEX interaction_deliveries_resource_idx
  ON interaction_deliveries (resource_id, created_at DESC);
CREATE INDEX interaction_deliveries_owner_idx
  ON interaction_deliveries (owner_account_id, created_at DESC);

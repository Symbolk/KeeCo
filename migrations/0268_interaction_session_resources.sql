-- 0265: explicit session ↔ browser-resource association (Browser Use ④-2).
-- The session pane's discovery face is the owner list (WP07); this table makes
-- the session's own browsers durable and queryable. Written by the API's
-- browser tool invoker at browser.open when the run carries a session context;
-- session-less runs never associate. Idempotent per (session_id, resource_id):
-- a replayed open keeps the FIRST association.

CREATE TABLE IF NOT EXISTS interaction_session_resources (
  session_id text NOT NULL,
  resource_id text NOT NULL REFERENCES interaction_resources(id),
  owner_account_id text NOT NULL,
  associated_at timestamptz NOT NULL,
  CONSTRAINT interaction_session_resources_link UNIQUE (session_id, resource_id)
);

CREATE INDEX IF NOT EXISTS interaction_session_resources_owner_idx
  ON interaction_session_resources (owner_account_id, session_id, associated_at DESC);

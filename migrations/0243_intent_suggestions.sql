CREATE TABLE intent_suggestions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  source_session_id text NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  source_call_id text NOT NULL,
  source_input_seq bigint NOT NULL,
  input jsonb NOT NULL,
  candidates jsonb NOT NULL,
  selection jsonb,
  destination jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  UNIQUE (tenant_id, source_session_id, source_call_id)
);

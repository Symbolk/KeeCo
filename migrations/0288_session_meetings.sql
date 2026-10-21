-- Meeting records extend the existing session; no parallel conversation owner.
CREATE TABLE session_meetings (
  session_id text PRIMARY KEY REFERENCES sessions(id),
  account_id text NOT NULL REFERENCES identity_accounts(id),
  body jsonb NOT NULL
);
CREATE TABLE session_meeting_calls (
  id text PRIMARY KEY,
  session_id text NOT NULL REFERENCES session_meetings(session_id),
  account_id text NOT NULL REFERENCES identity_accounts(id),
  model_id text NOT NULL,
  through_position integer NOT NULL,
  final boolean NOT NULL,
  status text NOT NULL,
  model_fingerprint text,
  usage jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE UNIQUE INDEX session_meeting_running_call ON session_meeting_calls(session_id) WHERE status='running';

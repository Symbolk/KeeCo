CREATE TABLE account_decision_preferences (
  account_id text PRIMARY KEY,
  completion text NOT NULL CHECK (completion IN ('automatic', 'human')),
  recovery text NOT NULL CHECK (recovery IN ('automatic', 'human')),
  revision integer NOT NULL
);
CREATE TABLE human_decision_preferences (
  session_id text PRIMARY KEY,
  completion text NOT NULL CHECK (completion IN ('automatic', 'human')),
  recovery text NOT NULL CHECK (recovery IN ('automatic', 'human')),
  revision integer NOT NULL
);
CREATE TABLE human_decision_requests (
  id text PRIMARY KEY, run_id text NOT NULL, runtime_session_id text NOT NULL,
  session_id text, account_id text NOT NULL, point text NOT NULL,
  digest text NOT NULL, request_json text NOT NULL, candidates text NOT NULL,
  input_seq integer NOT NULL, status text NOT NULL, requested_at text NOT NULL,
  expires_at text NOT NULL, choice text, answered_at text, answered_by text
);
CREATE INDEX human_decision_run ON human_decision_requests(run_id, status);
CREATE INDEX human_decision_session ON human_decision_requests(session_id, requested_at);
CREATE TABLE automatic_decision_history (
  id text PRIMARY KEY, session_id text NOT NULL, account_id text NOT NULL,
  point text NOT NULL, choice text, status text NOT NULL, requested_at text NOT NULL
);
CREATE INDEX automatic_decision_session ON automatic_decision_history(session_id, account_id, requested_at);

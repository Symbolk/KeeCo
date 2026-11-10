CREATE TABLE meeting_agenda_sources (
  id text PRIMARY KEY,
  account_id text NOT NULL REFERENCES identity_accounts(id),
  body jsonb NOT NULL,
  UNIQUE(account_id,id)
);
CREATE TABLE meeting_agenda_events (
  id text PRIMARY KEY,
  account_id text NOT NULL,
  source_id text NOT NULL,
  external_id text NOT NULL,
  body jsonb NOT NULL,
  FOREIGN KEY(account_id,source_id) REFERENCES meeting_agenda_sources(account_id,id),
  UNIQUE(account_id,source_id,external_id)
);
CREATE INDEX meeting_agenda_events_account ON meeting_agenda_events(account_id);
CREATE TABLE meeting_agenda_projects (
  account_id text PRIMARY KEY REFERENCES identity_accounts(id),
  project_id text NOT NULL UNIQUE REFERENCES projects(id)
);

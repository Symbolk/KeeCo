CREATE TABLE repository_push_verifications (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL REFERENCES repository_push_submissions(id),
  record TEXT NOT NULL
);
CREATE INDEX repository_push_verifications_submission
  ON repository_push_verifications (submission_id, id);

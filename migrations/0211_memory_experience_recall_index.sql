-- Rebuildable metadata only. Missing/stale coverage falls back to the authoritative catalog.
CREATE TABLE memory_experience_recall_index (
  owner_account_id text NOT NULL,
  id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  index_version text NOT NULL,
  eligible boolean NOT NULL,
  topics text[] NOT NULL,
  PRIMARY KEY (owner_account_id,id),
  FOREIGN KEY (owner_account_id,id) REFERENCES memory_experience_heads(owner_account_id,id) ON DELETE CASCADE
);
CREATE INDEX memory_experience_recall_candidates ON memory_experience_recall_index(owner_account_id,id COLLATE "C") WHERE eligible;

-- One data domain, with immutable generations and separate bounded row/content reads.
-- Preserve object key order in snapshots/source references; cast to jsonb only for comparison/indexing.
CREATE TABLE data_generations (
  id text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  account_id text NOT NULL,
  source_key text NOT NULL,
  representation json NOT NULL,
  payload_bytes bigint NOT NULL CHECK (payload_bytes >= 0),
  row_count integer NOT NULL CHECK (row_count >= 0),
  vector_count integer NOT NULL CHECK (vector_count >= 0),
  UNIQUE (account_id,id)
);
CREATE TABLE data_heads (
  account_id text NOT NULL,
  source_key text NOT NULL,
  generation_id text NOT NULL,
  PRIMARY KEY (account_id,source_key),
  FOREIGN KEY (account_id,generation_id) REFERENCES data_generations(account_id,id) ON DELETE RESTRICT
);
CREATE TABLE data_session_sources (
  account_id text NOT NULL,
  session_id text NOT NULL,
  source_key text NOT NULL,
  PRIMARY KEY (account_id,session_id,source_key)
);
CREATE TABLE data_generation_content (
  generation_id text PRIMARY KEY REFERENCES data_generations(id) ON DELETE CASCADE,
  text text NOT NULL,
  vector json NOT NULL
);
CREATE TABLE data_generation_rows (
  generation_id text NOT NULL REFERENCES data_generations(id) ON DELETE CASCADE,
  row_index integer NOT NULL CHECK (row_index >= 0),
  row_values json NOT NULL,
  locator text,
  cell_types json,
  graph_evidence json,
  PRIMARY KEY (generation_id,row_index)
);
CREATE INDEX data_generations_account_page ON data_generations(account_id,id);
CREATE INDEX data_generations_resource ON data_generations(account_id,(representation::jsonb#>'{source,resource}'));
CREATE INDEX data_heads_generation ON data_heads(account_id,generation_id);
CREATE INDEX data_session_sources_resource ON data_session_sources(account_id,source_key,session_id);

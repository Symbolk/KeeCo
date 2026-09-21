-- Foundation metadata only. Agent state, outbox and operation receipts are future migrations.
CREATE TABLE keeco_metadata (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO keeco_metadata (key, value)
VALUES ('platform', '{"name":"KeeCo","schemaVersion":1}');

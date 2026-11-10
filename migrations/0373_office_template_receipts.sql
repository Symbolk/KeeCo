-- Template mutations keep their original actor and revision authority; retries reuse the result.
CREATE TABLE office_template_receipts (
  tenant_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  request_key TEXT NOT NULL,
  digest TEXT NOT NULL,
  result TEXT NOT NULL,
  PRIMARY KEY (tenant_id, owner_user_id, request_key)
);

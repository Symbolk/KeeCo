-- Saved default theme and brand. Create consumes these when the request
-- does not name its own theme or template. Clearing a column stops that use.
CREATE TABLE office_user_defaults (
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  theme_id text,
  brand_id text,
  updated_at text NOT NULL,
  PRIMARY KEY (tenant_id, user_id)
);

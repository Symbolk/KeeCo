-- Trust approvals are deployment-owned. No tenant HTTP API can write this whitelist.
CREATE TABLE plugin_trusted_content (
  name text NOT NULL,
  version text NOT NULL,
  content_digest text NOT NULL CHECK (content_digest ~ '^[0-9a-f]{64}$'),
  approved_by text NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (name, version, content_digest)
);
-- The operation CAS remains control_version; only applied changes advance this pin.
ALTER TABLE plugin_installations ADD COLUMN effective_version bigint NOT NULL DEFAULT 1 CHECK (effective_version > 0);
UPDATE plugin_installations SET effective_version=control_version;
CREATE TABLE plugin_harness_owners (
  owner_id text PRIMARY KEY,
  owner_fence text NOT NULL,
  heartbeat_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE plugin_instance_associations ADD COLUMN effective_version bigint NOT NULL DEFAULT 1 CHECK (effective_version > 0);
UPDATE plugin_instance_associations a SET effective_version=i.effective_version FROM plugin_installations i WHERE i.id=a.installation_id;

-- A standard package skill has its own durable acquisition, independent of
-- the process that handled the install request. A release tombstone fences a
-- late/replayed acquisition after disable, revoke or upgrade.
CREATE TABLE standard_skill_owners (
  tenant_id text NOT NULL,
  acquisition_key text NOT NULL,
  installation_id text NOT NULL REFERENCES plugin_installations(id),
  fingerprint text NOT NULL,
  skill_key text NOT NULL,
  skill_id text,
  revision_id text,
  manifest_digest text,
  publication_digest text,
  state text NOT NULL CHECK (state IN ('preparing', 'active', 'releasing', 'released')),
  acquired_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  PRIMARY KEY (tenant_id, acquisition_key),
  UNIQUE (tenant_id, skill_key),
  CHECK ((state = 'released') = (released_at IS NOT NULL))
);
CREATE INDEX standard_skill_owners_installation
  ON standard_skill_owners (installation_id, state);

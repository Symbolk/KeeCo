-- Retained native package versions and accepted assistant execution authority.
CREATE TABLE plugin_installation_versions (
  id text PRIMARY KEY,
  installation_id text NOT NULL REFERENCES plugin_installations(id),
  package_id text NOT NULL REFERENCES plugin_packages(id),
  dependency_lock jsonb NOT NULL,
  configuration_asset text NOT NULL,
  publication_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX plugin_installation_versions_installation ON plugin_installation_versions(installation_id, created_at DESC);
ALTER TABLE assistant_inputs ADD COLUMN execution_binding jsonb;

-- A dependency lock is replaced only by a reserved, history-backed package
-- version commit. Ordinary updates retain the immutable-lock invariant.
CREATE OR REPLACE FUNCTION reject_plugin_installation_dependency_lock_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.dependency_lock IS DISTINCT FROM OLD.dependency_lock THEN
    IF NEW.package_id = OLD.package_id OR NOT EXISTS (
      SELECT 1 FROM plugin_installation_versions v
      JOIN plugin_management_operations op ON op.operation_id=v.id
      WHERE v.installation_id=OLD.id AND v.package_id=OLD.package_id
        AND v.dependency_lock=OLD.dependency_lock
        AND op.installation_id=OLD.id AND op.kind='upgrade'
        AND op.phase='commit' AND op.settled_at IS NULL
        AND op.start_control_version=NEW.control_version
        AND split_part(op.target_version, ':', 1)=NEW.package_id
    ) THEN
      RAISE EXCEPTION 'installed plugin dependency lock is immutable outside a version commit';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- Cordis package providers are native/builtin, in addition to protocol packages.
ALTER TABLE plugin_provider_revisions DROP CONSTRAINT plugin_provider_revisions_check;
ALTER TABLE plugin_provider_revisions ADD CONSTRAINT plugin_provider_protocol_matrix CHECK (
  (provider_kind = 'platform' AND provider_protocol IN ('builtin', 'mcp'))
  OR (provider_kind = 'package' AND provider_protocol IN ('builtin', 'http', 'mcp'))
  OR (provider_kind = 'skill' AND provider_protocol = 'builtin')
  OR (provider_kind = 'agent' AND provider_protocol = 'agent')
);

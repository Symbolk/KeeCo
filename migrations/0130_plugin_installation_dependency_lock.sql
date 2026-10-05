-- Freeze the resolved package closure when an installation is created.
-- Older installations receive an empty lock and must be explicitly reinstalled
-- before activation; guessing a new dependency version is unsafe.
ALTER TABLE plugin_installations
  ADD COLUMN dependency_lock jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD CONSTRAINT plugin_installations_dependency_lock_array
    CHECK (jsonb_typeof(dependency_lock) = 'array');

-- A package with no declared dependencies has an unambiguous historical
-- closure. Preserve those installations; dependent packages need reinstall.
UPDATE plugin_installations AS installation
SET dependency_lock = jsonb_build_array(jsonb_build_object(
  'packageId', package.id,
  'sourceNamespace', package.source_namespace,
  'packageKey', package.package_key,
  'version', package.version,
  'digest', package.digest,
  'installOrder', 0
))
FROM plugin_packages AS package
WHERE installation.package_id = package.id
  AND installation.tenant_id = package.tenant_id
  AND package.dependencies = '[]'::jsonb;

CREATE FUNCTION reject_plugin_installation_dependency_lock_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.dependency_lock IS DISTINCT FROM OLD.dependency_lock THEN
    RAISE EXCEPTION 'installed plugin dependency lock is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER plugin_installation_dependency_lock_immutable
  BEFORE UPDATE ON plugin_installations
  FOR EACH ROW EXECUTE FUNCTION reject_plugin_installation_dependency_lock_change();

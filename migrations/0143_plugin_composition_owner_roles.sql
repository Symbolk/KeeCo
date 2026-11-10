-- Admission and execution are separate resources. A Worker receipt cannot
-- impersonate an API admission receipt when a release pointer changes.
ALTER TABLE plugin_composition_owners
  ADD COLUMN role text NOT NULL DEFAULT 'worker'
    CHECK (role IN ('api', 'worker'));

DROP INDEX plugin_composition_owners_ready;
CREATE INDEX plugin_composition_owners_ready
  ON plugin_composition_owners (scope, publication_id, role, lease_expires_at)
  WHERE state = 'active';

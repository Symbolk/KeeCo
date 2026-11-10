-- Each process acknowledges only the Fiber/resources it actually owns.
-- An expired lease is diagnostic evidence of a missing process, not proof of
-- external cleanup; only an explicit release receipt removes an owner.
CREATE TABLE plugin_installation_owners (
  installation_id text NOT NULL REFERENCES plugin_installations(id),
  owner_id text NOT NULL,
  fence bigint NOT NULL CHECK (fence > 0),
  state text NOT NULL CHECK (state IN ('preparing', 'active', 'released', 'release_failed')),
  lease_expires_at timestamptz NOT NULL,
  acquired_at timestamptz NOT NULL,
  released_at timestamptz,
  PRIMARY KEY (installation_id, owner_id),
  CHECK ((state = 'released') = (released_at IS NOT NULL))
);
CREATE INDEX plugin_installation_owners_outstanding
  ON plugin_installation_owners (installation_id, state)
  WHERE state <> 'released';

-- Existing active rows predate owner receipts. Keep their cleanup status
-- unknown until an operator reconciles them; a new process cannot infer that
-- old external resources disappeared merely because its lease expired.
INSERT INTO plugin_installation_owners
  (installation_id, owner_id, fence, state, lease_expires_at, acquired_at)
SELECT id, 'legacy-unconfirmed', 1, 'release_failed', now(), now()
  FROM plugin_installations
 WHERE observed_state IN ('active', 'activating', 'releasing');

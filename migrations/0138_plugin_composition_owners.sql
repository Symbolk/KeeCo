-- A publication is selectable only while a process has prepared its exact
-- trusted Cordis composition and holds a live, fenced owner receipt.
-- Expiry closes admission; it never proves that external resources released.
CREATE TABLE plugin_composition_owners (
  scope text NOT NULL CHECK (length(trim(scope)) BETWEEN 1 AND 160),
  publication_id text NOT NULL REFERENCES plugin_composition_publications(publication_id),
  owner_id text NOT NULL CHECK (length(trim(owner_id)) BETWEEN 1 AND 160),
  fence bigint NOT NULL CHECK (fence > 0),
  state text NOT NULL CHECK (state IN ('preparing', 'active', 'released', 'release_failed')),
  lease_expires_at timestamptz NOT NULL,
  acquired_at timestamptz NOT NULL,
  released_at timestamptz,
  PRIMARY KEY (scope, publication_id, owner_id),
  CHECK ((state = 'released') = (released_at IS NOT NULL))
);

CREATE INDEX plugin_composition_owners_ready
  ON plugin_composition_owners (scope, publication_id, lease_expires_at)
  WHERE state = 'active';

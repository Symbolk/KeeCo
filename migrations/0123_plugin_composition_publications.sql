-- Immutable exact-code composition records and a CAS admission pointer.
-- Publication only changes the pointer for new work; Run bindings and old
-- resource scopes retain their own lifetime until the owner confirms drain.
CREATE TABLE plugin_composition_publications (
  publication_id text PRIMARY KEY CHECK (publication_id ~ '^sha256:[0-9a-f]{64}$'),
  profile jsonb NOT NULL CHECK (jsonb_typeof(profile) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT plugin_composition_publication_identity CHECK (profile->>'publicationId' = publication_id)
);

CREATE TABLE plugin_composition_heads (
  scope text PRIMARY KEY CHECK (length(trim(scope)) BETWEEN 1 AND 160),
  generation bigint NOT NULL CHECK (generation > 0),
  publication_id text NOT NULL REFERENCES plugin_composition_publications(publication_id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

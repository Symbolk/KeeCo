-- A Run keeps the composition head observed in its admission transaction.
-- Existing rows predate this binding and remain explicitly unbound.
ALTER TABLE agent_runs
  ADD COLUMN composition_publication_id text REFERENCES plugin_composition_publications(publication_id),
  ADD COLUMN composition_generation bigint;

ALTER TABLE agent_runs
  ADD CONSTRAINT agent_runs_composition_binding_check CHECK (
    (composition_generation IS NULL AND composition_publication_id IS NULL)
    OR (composition_generation = 0 AND composition_publication_id IS NULL)
    OR (composition_generation > 0 AND composition_publication_id IS NOT NULL)
  );

CREATE INDEX agent_runs_composition_publication_idx
  ON agent_runs (composition_publication_id)
  WHERE composition_publication_id IS NOT NULL;

-- A published Run records the exact admission scope so owner handoff can
-- distinguish active Runs from unrelated workspaces. Older published Runs
-- have a NULL scope and are conservatively treated as possible matches.
ALTER TABLE agent_runs
  ADD COLUMN composition_scope text;

ALTER TABLE agent_runs
  ADD CONSTRAINT agent_runs_composition_scope_check CHECK (
    composition_scope IS NULL OR composition_publication_id IS NOT NULL
  );

CREATE INDEX agent_runs_composition_drain_idx
  ON agent_runs (composition_publication_id, composition_scope)
  WHERE status IN ('pending', 'running', 'canceling')
    AND composition_publication_id IS NOT NULL;

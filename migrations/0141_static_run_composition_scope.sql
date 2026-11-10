-- Even the unpublished static profile has an execution composition scope.
-- Exact scope on every newly admitted Run keeps dispatch and recovery isolated
-- when different execution workspaces coexist on the same ledger.
ALTER TABLE agent_runs
  DROP CONSTRAINT agent_runs_composition_scope_check;

ALTER TABLE agent_runs
  ADD CONSTRAINT agent_runs_composition_scope_check CHECK (
    composition_scope IS NULL OR composition_generation IS NOT NULL
  );

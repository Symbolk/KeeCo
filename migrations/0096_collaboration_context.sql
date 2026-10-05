ALTER TABLE collaboration_runs ADD COLUMN context_snapshot jsonb;
CREATE TABLE collaboration_context_projections (
  collaboration_id text PRIMARY KEY REFERENCES collaborations(id) ON DELETE CASCADE,
  projection jsonb NOT NULL
);

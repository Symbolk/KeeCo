-- Multi-agent parallel branch orchestration: one outer collaboration run may
-- fan out to several inner agent-runtime runs. Branch state lives on the outer
-- row as a jsonb array (null keeps the single-branch shape unchanged).
ALTER TABLE collaboration_runs ADD COLUMN branches jsonb;

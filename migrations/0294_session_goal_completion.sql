-- Completion provenance is distinct from a run ending or exhausting a budget.
ALTER TABLE session_goals ADD COLUMN completion jsonb;

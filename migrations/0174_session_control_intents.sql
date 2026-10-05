ALTER TABLE session_controls ADD COLUMN IF NOT EXISTS intent JSONB;
-- NULL is historical unknown intent and must not be re-driven as a new gesture.

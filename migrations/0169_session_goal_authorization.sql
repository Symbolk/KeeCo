-- New goals retain the initiating principal and the context ceiling.
-- Historical rows stay NULL and cannot wake under an inferred owner grant.
-- AUTHORIZATION is a reserved PostgreSQL keyword: the column must be quoted
-- or every fresh-schema run fails at this statement (same for INSERT column
-- lists in pg.ts).
ALTER TABLE session_goals ADD COLUMN IF NOT EXISTS "authorization" jsonb;

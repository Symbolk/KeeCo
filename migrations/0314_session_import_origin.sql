-- Independent imported history belongs to the original Session owner.
-- It never imports inputs, memberships, approvals, goals, Runs or execution bindings.
ALTER TABLE sessions ADD COLUMN import_origin jsonb;

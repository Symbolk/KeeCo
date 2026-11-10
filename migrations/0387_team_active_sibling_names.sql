-- A retired department keeps its name, ID and historical references. Its name
-- becomes available to current siblings. Keep deferred checking for directory imports.
ALTER TABLE teams
  ADD COLUMN retired_name_owner text GENERATED ALWAYS AS
    (CASE WHEN deleted THEN id ELSE NULL END) STORED,
  DROP CONSTRAINT teams_sibling_name;
ALTER TABLE teams ADD CONSTRAINT teams_sibling_name
  UNIQUE NULLS NOT DISTINCT (tenant_id, parent_team_id, name, retired_name_owner)
  DEFERRABLE INITIALLY DEFERRED;

-- A private draft belongs to one author within the skill's resource scope.
-- Preserve all existing rows and their recorded authors; do not reassign data.
ALTER TABLE skill_drafts DROP CONSTRAINT skill_drafts_pkey;
ALTER TABLE skill_drafts ADD PRIMARY KEY (tenant_id, skill_id, owner_user_id);

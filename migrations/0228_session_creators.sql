-- Creator workflow state references the existing Agent and Skill authorities.
-- Domain drafts/releases remain in their original owners, never copied here.
CREATE TABLE session_creations (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  owner_user_id text NOT NULL,
  session_id text NOT NULL,
  request_key text NOT NULL,
  body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, owner_user_id, session_id, request_key)
);
CREATE INDEX session_creations_session ON session_creations (tenant_id, owner_user_id, session_id);

-- A Session source is written only through the authenticated creator port.
ALTER TABLE skill_drafts DROP CONSTRAINT skill_drafts_source_ref_check;
ALTER TABLE skill_drafts ADD CONSTRAINT skill_drafts_source_ref_check
  CHECK (source_ref ~ '^(experience|conversion|session):' AND length(source_ref) <= 160);

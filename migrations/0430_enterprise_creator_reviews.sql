CREATE TABLE enterprise_creator_reviews (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  submitted_by text NOT NULL,
  source_tenant_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('agent', 'skill', 'plugin')),
  work_id text NOT NULL,
  source_version text NOT NULL,
  title text NOT NULL,
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  decision text NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending', 'returned', 'approved')),
  reason text NOT NULL DEFAULT '',
  reviewed_by text,
  reviewed_at timestamptz,
  target_id text,
  target_draft_version bigint,
  target_revision_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (decision <> 'returned' OR length(btrim(reason)) > 0),
  CHECK (decision = 'pending' OR reviewed_at IS NOT NULL),
  CHECK (target_draft_version IS NULL OR kind = 'agent')
);

CREATE INDEX enterprise_creator_reviews_work
  ON enterprise_creator_reviews (tenant_id, source_tenant_id, kind, work_id, id DESC);
CREATE INDEX enterprise_creator_reviews_inbox ON enterprise_creator_reviews (tenant_id, id DESC);
CREATE INDEX enterprise_creator_reviews_employee
  ON enterprise_creator_reviews (tenant_id, submitted_by, id DESC);
CREATE INDEX enterprise_creator_reviews_enterprise_agent
  ON enterprise_creator_reviews (tenant_id, target_id, target_draft_version)
  WHERE kind = 'agent' AND decision = 'approved';
CREATE UNIQUE INDEX enterprise_creator_reviews_one_pending
  ON enterprise_creator_reviews (tenant_id, source_tenant_id, kind, work_id)
  WHERE decision = 'pending';

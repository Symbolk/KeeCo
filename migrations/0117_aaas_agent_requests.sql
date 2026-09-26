-- 0117: AaaS agent requests (self surface).
--
-- Product feedback / agent requests submitted from the frozen self frontend
-- (PlatformFeedback, ModuleFeedbackRail). Tenant- and owner-scoped; status
-- stays 'pending' until a triage plane exists — the row is the durable record
-- of the request, never an execution claim.

CREATE TABLE IF NOT EXISTS aaas_agent_requests (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  title text NOT NULL,
  description text NOT NULL,
  category text NOT NULL DEFAULT '',
  source text NOT NULL DEFAULT '',
  contact_email text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'triaged', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS aaas_agent_requests_tenant_idx
  ON aaas_agent_requests (tenant_id, created_at DESC);

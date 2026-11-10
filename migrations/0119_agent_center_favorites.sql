-- 0119: Agent center favorites (self surface).
--
-- Per-user agent favorites toggled from the frozen market page. Scoped to
-- (tenant, user, agent); a favorite is presentation state only — it grants
-- no execution or access rights.

CREATE TABLE IF NOT EXISTS agent_center_favorites (
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  agent_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, agent_id)
);

CREATE INDEX IF NOT EXISTS agent_center_favorites_agent_idx
  ON agent_center_favorites (tenant_id, agent_id);

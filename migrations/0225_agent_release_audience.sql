-- T7 (agent development plan): release audience separation. The channel
-- vocabulary (stable/beta/canary) is a ROLLOUT dimension and stays unchanged;
-- audience answers a different question — WHO the release exists for:
--   'store'   — the explicit share/publish act (visible to the store surface;
--               never created by save, debug, or personal-use activation)
--   'personal'— the private publish+install transaction behind 用于会话
--               (更新使用配置); never listed by any store surface
-- Existing rows default to 'store': every release so far came from the
-- explicit publish endpoint. The publish-idempotency unique key widens with
-- the audience so a personal release and a store release of the SAME revision
-- on the SAME channel coexist as two rows with independent revocation
-- lifecycles — revoking the store listing never kills private installs, and
-- activating personal use never publishes anything publicly.
ALTER TABLE agent_releases ADD COLUMN audience text NOT NULL DEFAULT 'store';

ALTER TABLE agent_releases DROP CONSTRAINT
  agent_releases_tenant_id_agent_id_revision_id_channel_key;

ALTER TABLE agent_releases ADD CONSTRAINT
  agent_releases_tenant_agent_revision_channel_audience_key
  UNIQUE (tenant_id, agent_id, revision_id, channel, audience);

ALTER TABLE agent_releases ADD CONSTRAINT agent_releases_audience_shape CHECK (
  audience IN ('personal', 'store')
);

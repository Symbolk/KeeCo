-- 0072: Channel credentials — WeCom agent id (P19 batch 36).
--
-- Fidelity port of the legacy WeCom credentials
-- (plugins/builtin/channel/wecom): agent_id is required by the outbound
-- sender (message/send), which stays unwired until the outbound plane
-- lands; storing it now keeps the credential row the single source of
-- truth for the full legacy webhook+send material.

ALTER TABLE channel_credentials
  ADD COLUMN IF NOT EXISTS agent_id bigint NOT NULL DEFAULT 0;

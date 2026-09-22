-- 0071: Channel credentials — full legacy webhook material (P19 batch 35).
--
-- Fidelity port of the legacy Go installConfig
-- (plugins/builtin/channel/feishu): the webhook ingress needs more than the
-- encrypt key. app_secret feeds the (still unwired) outbound sender;
-- verification_token enables token-only webhook mode; group_mentions and
-- timestamp_window_sec carry the group-admission policy and the replay
-- window. Defaults reproduce the batch-34 behavior for existing rows.

ALTER TABLE channel_credentials
  ADD COLUMN IF NOT EXISTS verification_token text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS app_secret text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS group_mentions boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS timestamp_window_sec bigint NOT NULL DEFAULT 0;

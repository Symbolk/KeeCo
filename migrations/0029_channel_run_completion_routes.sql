-- P15 batch 2: durable reply routing for channel-admitted collaboration runs
-- (legacy 0255). Execution recovery is independent of the process that
-- accepted the provider event, so the provider destination must survive that
-- process as well. Platform stance: no FK into tenants/identity tables.
CREATE TABLE channel_run_completion_routes (
  run_id text PRIMARY KEY,
  tenant_id text NOT NULL CHECK (length(tenant_id) BETWEEN 1 AND 128),
  user_id text NOT NULL CHECK (length(user_id) BETWEEN 1 AND 128),
  collaboration_id text NOT NULL,
  provider text NOT NULL CHECK (provider IN ('feishu', 'wecom', 'dingtalk', 'wechat', 'telegram')),
  account_id text NOT NULL CHECK (length(account_id) BETWEEN 1 AND 256),
  provider_conversation text NOT NULL CHECK (length(provider_conversation) BETWEEN 1 AND 256),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'checking', 'completed')),
  next_check_at timestamptz NOT NULL,
  fence_token bigint NOT NULL DEFAULT 0 CHECK (fence_token >= 0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  completed_at timestamptz,
  CHECK (updated_at >= created_at),
  CHECK (state <> 'completed' OR completed_at IS NOT NULL)
);

CREATE INDEX channel_run_completion_routes_due_idx
  ON channel_run_completion_routes (state, next_check_at)
  WHERE state IN ('pending', 'checking');

CREATE INDEX channel_run_completion_routes_tenant_idx
  ON channel_run_completion_routes (tenant_id, created_at DESC);

-- 连接核心存储（2026-10-30 身份、设备与连接器的插件设计 §5）。
-- SQLite（设备）由 @keeco/connections 自己的存储类建表；本迁移把相同的
-- 表结构建在 keeco schema。凭据仍留在 credentials 表的密封记录中
-- （connection/<id>、connection-attempt/<attemptId>、provider-app/<appId>）。

-- 提供方应用（产品应用 / 企业应用 / 个人应用）。
CREATE TABLE connection_provider_apps (
  id text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  provider_id text NOT NULL,
  app_type text NOT NULL CHECK (app_type IN ('product','enterprise','personal')),
  client_type text NOT NULL CHECK (client_type IN ('public','confidential')),
  tenant_id text,
  -- tenant_id 的规范化镜像（平台应用为 ''）；唯一键用普通列，两端方言一致。
  tenant_scope text NOT NULL DEFAULT '',
  client_id text NOT NULL,
  secret_ref text,
  redirect_uris jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired')),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (provider_id, tenant_scope, client_id)
);

-- 外部账号：提供方上的稳定主体（subject），一个外部账号可被多个归属连接。
CREATE TABLE connection_external_accounts (
  id text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  provider_id text NOT NULL,
  provider_app_id text NOT NULL REFERENCES connection_provider_apps(id) ON DELETE RESTRICT,
  subject text NOT NULL,
  tenant_key text,
  label text NOT NULL,
  first_seen_at timestamptz NOT NULL,
  UNIQUE (provider_app_id, subject)
);

-- 连接索引行：不落令牌本体；凭据在 credentials。
CREATE TABLE connections (
  id text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  provider_id text NOT NULL,
  provider_app_id text REFERENCES connection_provider_apps(id) ON DELETE RESTRICT,
  external_account_id text REFERENCES connection_external_accounts(id) ON DELETE RESTRICT,
  auth_method text NOT NULL,
  granted_scopes jsonb NOT NULL DEFAULT '[]'::jsonb,
  enabled_operations jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','reauth_required','revoke_pending','revoked')),
  credential_revision integer NOT NULL DEFAULT 1 CHECK (credential_revision > 0),
  expires_at timestamptz,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
-- 同一归属、同一应用、同一外部账号只能有一条 active。
CREATE UNIQUE INDEX connections_one_active
  ON connections (tenant_id, user_id, provider_app_id, external_account_id)
  WHERE status = 'active' AND provider_app_id IS NOT NULL AND external_account_id IS NOT NULL;
CREATE INDEX connections_owner ON connections (tenant_id, user_id);

-- 授权尝试：审计行不删除；过期由清理任务标记。
CREATE TABLE connection_auth_attempts (
  id text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  initiator_kind text NOT NULL,
  provider_id text NOT NULL,
  provider_app_id text REFERENCES connection_provider_apps(id) ON DELETE RESTRICT,
  auth_method text NOT NULL,
  connection_id text REFERENCES connections(id) ON DELETE SET NULL,
  requested_scopes jsonb NOT NULL DEFAULT '[]'::jsonb,
  state_hash text,
  return_to jsonb,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','completed','failed','cancelled','expired')),
  failure_code text,
  -- 当前对话框步骤；页面刷新后恢复渲染。秘密仍只在 credentials。
  last_step jsonb,
  lease_owner text,
  lease_until timestamptz,
  expires_at timestamptz,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX connection_auth_attempts_pending ON connection_auth_attempts (tenant_id, user_id, status);

-- 连接偏好：session / project / global 三级，引用即弱引用（不外键业务表）。
CREATE TABLE connection_preferences (
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  level text NOT NULL CHECK (level IN ('session','project','global')),
  ref_id text NOT NULL,
  connector_id text NOT NULL,
  connection_id text NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  PRIMARY KEY (tenant_id, user_id, level, ref_id, connector_id)
);

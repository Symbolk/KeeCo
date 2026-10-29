-- Preserve the original account-wide rows and events as migration evidence.
ALTER TABLE account_capability_settings RENAME TO legacy_account_capability_settings;
CREATE TABLE account_capability_settings (
  account_id text NOT NULL REFERENCES identity_accounts(id),
  executor_key text NOT NULL,
  capability text NOT NULL,
  enabled boolean NOT NULL,
  revision integer NOT NULL,
  authorization_scope jsonb,
  mode text NOT NULL CHECK(mode IN ('unset','allow','deny')),
  migrated_from text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(account_id,executor_key,capability)
);
INSERT INTO account_capability_settings
  (account_id,executor_key,capability,enabled,revision,authorization_scope,mode,migrated_from,updated_at)
SELECT account_id,'builtin:assistant',capability,CASE WHEN mode='ask' THEN false ELSE enabled END,revision,authorization_scope,
  CASE WHEN mode='ask' THEN 'unset' ELSE COALESCE(mode,CASE WHEN enabled THEN 'allow' ELSE 'deny' END) END,
  'account:agents',updated_at FROM legacy_account_capability_settings;
-- Freeze the migration to installations that existed at this migration.
-- New installations and external executors never inherit these grants.
INSERT INTO account_capability_settings
  (account_id,executor_key,capability,enabled,revision,authorization_scope,mode,migrated_from,updated_at)
SELECT DISTINCT s.account_id,'agent:' || i.agent_id || ':' || i.id,s.capability,CASE WHEN s.mode='ask' THEN false ELSE s.enabled END,s.revision,s.authorization_scope,
  CASE WHEN s.mode='ask' THEN 'unset' ELSE COALESCE(s.mode,CASE WHEN s.enabled THEN 'allow' ELSE 'deny' END) END,
  'account:agents',s.updated_at
FROM legacy_account_capability_settings s
JOIN identity_account_memberships m ON m.account_id=s.account_id AND m.status='linked'
JOIN agent_installations i ON i.tenant_id=m.tenant_id AND i.status='installed';
ALTER TABLE account_capability_setting_events ADD COLUMN executor_key text NOT NULL DEFAULT 'account:agents';
ALTER TABLE account_capability_setting_events DROP CONSTRAINT account_capability_setting_events_mode_check;
ALTER TABLE account_capability_setting_events ADD CONSTRAINT account_capability_setting_events_mode_check CHECK(mode IN ('ask','unset','allow','deny'));
CREATE TABLE capability_task_delegations (
  id text PRIMARY KEY, run_id text NOT NULL REFERENCES agent_runs(id),
  executor_key text NOT NULL, capability text NOT NULL, scope jsonb NOT NULL,
  settings_revision integer NOT NULL, policy_revision integer NOT NULL,
  source_call_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(run_id,executor_key,capability)
);

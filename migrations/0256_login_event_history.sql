-- Add the audit fields consumed by the login-history API. Historical sessions
-- prove session issuance only; never infer password/Feishu or a login surface.
ALTER TABLE login_events
  ADD COLUMN account_id text NOT NULL DEFAULT '',
  ADD COLUMN method text NOT NULL DEFAULT 'unknown',
  ADD COLUMN surface text NOT NULL DEFAULT 'unknown',
  ADD COLUMN reason text NOT NULL DEFAULT '',
  ADD COLUMN user_agent text NOT NULL DEFAULT '',
  ADD COLUMN request_id text NOT NULL DEFAULT '',
  ADD COLUMN source_session text UNIQUE,
  ADD COLUMN failure_count integer NOT NULL DEFAULT 0,
  ADD COLUMN remaining_attempts integer NOT NULL DEFAULT 0;

INSERT INTO login_events(id,tenant_id,user_id,account_id,email,outcome,ip,created_at,user_agent,reason,source_session)
SELECT keeco_uuid_v7()::text,s.tenant_id,s.user_id,coalesce(m.account_id,''),u.email,'success',coalesce(s.ip,''),s.created_at,
  coalesce(s.user_agent,''),'historical_session','legacy:'||s.id
FROM identity_sessions s JOIN identity_users u ON u.id=s.user_id
LEFT JOIN identity_account_memberships m ON m.user_id=s.user_id
ON CONFLICT(source_session) DO NOTHING;

-- Personal/account sessions belong only to their account owner context, not to
-- every organization the account has joined. Local bootstrap is not a login.
INSERT INTO login_events(id,tenant_id,user_id,account_id,email,outcome,ip,created_at,user_agent,method,reason,source_session)
SELECT keeco_uuid_v7()::text,u.tenant_id,u.id,a.id,c.email,'success',coalesce(s.ip,''),s.created_at,
  coalesce(s.user_agent,''),CASE WHEN s.authenticated_by IN ('password','feishu') THEN s.authenticated_by ELSE 'unknown' END,
  'historical_session','account:'||s.id
FROM identity_account_sessions s JOIN identity_accounts a ON a.id=s.account_id
JOIN identity_account_credentials c ON c.account_id=a.id JOIN identity_users u ON u.id=a.owner_user_id
WHERE s.authenticated_by <> 'local-default'
ON CONFLICT(source_session) DO NOTHING;
CREATE INDEX login_events_tenant_method_time ON login_events(tenant_id,method,created_at DESC);

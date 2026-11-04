-- Authority-owned evidence. No FK cascade: disconnecting a resource must retain its audit history.
CREATE TABLE authorization_decisions (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL,
  principal_kind TEXT NOT NULL, principal_id TEXT NOT NULL, action TEXT NOT NULL,
  resource_type TEXT NOT NULL, resource_id TEXT, effect TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL, payload JSONB NOT NULL
);
CREATE INDEX authorization_decisions_scope_time ON authorization_decisions(tenant_id,user_id,occurred_at);
CREATE TABLE connection_egress_audit (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, connection_id TEXT,
  request_id TEXT NOT NULL, exchange_id TEXT NOT NULL, provider_id TEXT NOT NULL,
  operation_id TEXT NOT NULL, outcome TEXT NOT NULL, occurred_at TIMESTAMPTZ NOT NULL, payload JSONB NOT NULL
);
CREATE INDEX connection_egress_audit_exchange ON connection_egress_audit(tenant_id,exchange_id,occurred_at);

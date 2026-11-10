CREATE INDEX IF NOT EXISTS workflow_executions_owner_page
ON workflow_executions(tenant_id, created_by, created_at DESC, id DESC);

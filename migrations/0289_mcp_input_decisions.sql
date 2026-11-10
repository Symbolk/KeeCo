-- MCP execution owners and API instances share scoped, expiring input requests.
-- Answers do not confer tool authority; the runtime rechecks its sealed call
-- before the durable round claim and continuation send.
CREATE TABLE mcp_input_decisions (
 id text PRIMARY KEY,
 tenant_id text NOT NULL,
 workspace_id text NOT NULL,
 user_id text NOT NULL,
 expires_at timestamptz NOT NULL,
 facts jsonb NOT NULL
);
CREATE INDEX mcp_input_decision_owner ON mcp_input_decisions(tenant_id,workspace_id,user_id,expires_at);
CREATE INDEX mcp_input_decision_expiry ON mcp_input_decisions(expires_at);
CREATE TRIGGER reject_purged_tenant_write BEFORE INSERT OR UPDATE ON mcp_input_decisions FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();

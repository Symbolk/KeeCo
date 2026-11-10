-- 0062: Operations audit trail (P21 center ops console).
--
-- Records operator actions from the capacity-scheduling and runtime-events
-- action endpoints. The ops pages project honest state; actions leave a
-- durable trail so the audit tab on each page serves real records.

CREATE TABLE IF NOT EXISTS ops_audit_trail (
  id text PRIMARY KEY,
  action text NOT NULL,
  resource_id text NOT NULL DEFAULT '',
  actor_id text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ops_audit_trail_created_idx ON ops_audit_trail (created_at DESC);

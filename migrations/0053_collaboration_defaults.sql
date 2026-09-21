-- Per-user collaboration defaults (model preference, permission mode,
-- thinking effort, speed preference, pinned collaboration plugins) backing
-- the legacy `/api/self/v1/collaboration-defaults` self surface. Database-owned,
-- same ownership rule as model_preferences.

CREATE TABLE collaboration_defaults (
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  model_preference text NOT NULL,
  permission_mode text NOT NULL,
  thinking_effort text NOT NULL,
  speed_preference text NOT NULL,
  plugin_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, user_id)
);

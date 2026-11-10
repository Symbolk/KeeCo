-- P15 batch 1: user notifications (legacy 0027 employee_notifications +
-- 0236 rename to app_notifications merged). The legacy migration matched the
-- tenants/users column types dynamically and FK'd users(id); this platform's
-- foundation stance (see 0026) keeps owner ids as scoped text WITHOUT foreign
-- keys into identity tables, so truncation/rotation of identity fixtures stays
-- legal — the active-owner guard on Create is enforced by the INSERT … SELECT
-- join instead. The legacy database gen_short_id() function is NOT recreated —
-- IDs are allocated by the application with the same 12-alphanumeric shape
-- kept by the CHECK below.
CREATE TABLE app_notifications (
  id text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9]{12}$'),
  tenant_id text NOT NULL CHECK (length(tenant_id) BETWEEN 1 AND 128),
  user_id text NOT NULL CHECK (length(user_id) BETWEEN 1 AND 128),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  body text NOT NULL DEFAULT '',
  level text NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'success', 'warning', 'error')),
  action_label text NOT NULL DEFAULT '',
  action_route text NOT NULL DEFAULT '' CHECK (octet_length(action_route) <= 512),
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX app_notifications_owner_created_idx
  ON app_notifications (tenant_id, user_id, created_at DESC);

CREATE INDEX app_notifications_owner_unread_idx
  ON app_notifications (tenant_id, user_id, created_at DESC)
  WHERE read_at IS NULL;

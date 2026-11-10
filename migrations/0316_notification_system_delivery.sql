CREATE TABLE notification_system_delivery (
  notification_id text PRIMARY KEY REFERENCES app_notifications(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('shown','failed')),
  attempted_at text NOT NULL
);

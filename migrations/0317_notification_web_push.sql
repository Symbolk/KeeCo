CREATE TABLE notification_push_subscriptions (
  id text PRIMARY KEY,
  account_id text NOT NULL REFERENCES identity_accounts(id) ON DELETE CASCADE,
  session_id text NOT NULL REFERENCES identity_account_sessions(id) ON DELETE CASCADE,
  endpoint_hash text NOT NULL UNIQUE,
  subscription_sealed text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notification_push_account ON notification_push_subscriptions(account_id, session_id);
CREATE TABLE notification_push_deliveries (
  id text PRIMARY KEY,
  subscription_id text NOT NULL REFERENCES notification_push_subscriptions(id) ON DELETE CASCADE,
  notification_id text NOT NULL REFERENCES app_notifications(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('pending','accepted','failed')) DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_token text,
  lease_until timestamptz,
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(subscription_id, notification_id)
);
CREATE INDEX notification_push_due ON notification_push_deliveries(next_attempt_at)
  WHERE status='pending';

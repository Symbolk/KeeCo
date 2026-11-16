-- Durable native ModelGateway jobs. Keep task/receipt identity after provider or model retirement.
CREATE TABLE model_video_jobs (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  model_identifier text NOT NULL,
  idempotency_key text NOT NULL,
  record jsonb NOT NULL,
  version integer NOT NULL DEFAULT 0,
  next_poll_at bigint,
  lease_token uuid,
  lease_until bigint NOT NULL DEFAULT 0,
  cancel_requested boolean NOT NULL DEFAULT false,
  UNIQUE(tenant_id,user_id,idempotency_key)
);
CREATE INDEX model_video_jobs_due ON model_video_jobs(next_poll_at,lease_until) WHERE next_poll_at IS NOT NULL;
CREATE INDEX model_video_jobs_owner ON model_video_jobs(tenant_id,user_id,id DESC);

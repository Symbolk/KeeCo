-- Forward migration 0044: capability conversion jobs/events/audit with lease columns.
-- Promoted verbatim by root (round 21, 2026-09-20 00:55) from
-- docs/verification/P21e-schema.sql; depends on 0001.

-- P21e SCHEMA CANDIDATE — capability conversion jobs (capabilityconversion).
-- This file is a CANDIDATE for review, not a migration: it does not claim a
-- migration number (the next number is the integrator's to assign) and is
-- never applied by P21e. Tables are unqualified like every migration in this
-- repo: the pool's search_path resolves them into the keeco schema, so
-- the co-tenant old database's public tables are never touched.
--
-- Column shapes track the legacy contract exactly where behavior depends on
-- it (legacy migrations 0301 / 0302 / 0314 / 0316 / 0321 / 0323 / 0366):
-- tenant-scoped PK (tenant_id, id), the owner-scoped partial idempotency
-- unique index, the widened target_kind/status/route CHECKs, the versioned
-- external execution receipt columns, and the experience_snapshot jsonb
-- object CHECK (keys/version/tenant/owner/digest pinned in the table).
--
-- Deliberate additions beyond legacy (documented in P21e.md §2):
--   * lease_owner / lease_until — recovery lease for the background sweep.
--     Legacy recovery was pull-only (GetJob refresh); a crashed process left
--     active jobs stranded until someone polled. The lease makes recovery
--     push-based and multi-process safe. Existing-row reads tolerate the
--     defaults ('' / NULL = unclaimed).
--   * capability_conversion_audit_log — lifecycle audit (create / start /
--     cancel / complete / fail) written in the same transaction as the
--     mutation. Legacy audited nothing; the port adds it so an audit failure
--     rolls the mutation back instead of leaving an unaudited write.

CREATE TABLE capability_conversion_jobs (
  tenant_id text NOT NULL,
  id text NOT NULL CHECK (length(id) BETWEEN 1 AND 128),
  owner_user_id text NOT NULL,
  target_kind text NOT NULL CHECK (target_kind IN ('agent','skill','plugin','workflow')),
  prompt text NOT NULL CHECK (length(prompt) BETWEEN 1 AND 65536),
  status text NOT NULL CHECK (status IN (
    'queued','admitted','running','waiting_product','waiting_approval',
    'cancelling','completed','failed','cancelled'
  )),
  sandbox_id text NOT NULL DEFAULT '',
  service_name text NOT NULL DEFAULT '',
  task_id text NOT NULL DEFAULT '',
  run_id text NOT NULL DEFAULT '',
  agent_id text NOT NULL DEFAULT '',
  collaboration_id text NOT NULL DEFAULT '',
  grant_id text NOT NULL DEFAULT '',
  route text NOT NULL DEFAULT ''
    CHECK (route IN ('','platform_native','external_workspace')),
  reason_code text NOT NULL DEFAULT '',
  policy_revision_id text NOT NULL DEFAULT '',
  policy_digest text NOT NULL DEFAULT '',
  agent_slot_binding_ref text NOT NULL DEFAULT '',
  authoring_plugin_key text NOT NULL DEFAULT '',
  -- Versioned external execution receipt; recovery never rewrites set values.
  external_task_id text NOT NULL DEFAULT '',
  external_queue_id text NOT NULL DEFAULT '',
  external_run_id text NOT NULL DEFAULT '',
  external_trace_id text NOT NULL DEFAULT '',
  result_text text NOT NULL DEFAULT '',
  product_id text NOT NULL DEFAULT '',
  product_name text NOT NULL DEFAULT '',
  product_revision text NOT NULL DEFAULT '',
  write_receipt_operation_id text NOT NULL DEFAULT '',
  write_receipt_idempotency_key text NOT NULL DEFAULT '',
  write_receipt_digest text NOT NULL DEFAULT '',
  write_receipt_occurred_at timestamptz,
  last_error text NOT NULL DEFAULT '',
  idempotency_key text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  -- Immutable, owner-scoped experience evidence stored with its draft job
  -- (legacy 0366). Status updates never replace the evidence column.
  experience_snapshot jsonb CHECK (experience_snapshot IS NULL OR (
    jsonb_typeof(experience_snapshot) = 'object'
    AND experience_snapshot ?& ARRAY['version','tenantId','ownerUserId','digest','id','matterId','acceptance']
    AND experience_snapshot->>'version' = '1'
    AND experience_snapshot->>'tenantId' = tenant_id
    AND experience_snapshot->>'ownerUserId' = owner_user_id
    AND experience_snapshot->>'digest' ~ '^sha256:[a-f0-9]{64}$'
  )),
  -- Recovery lease (addition beyond legacy, see header). '' / NULL = free.
  lease_owner text NOT NULL DEFAULT '',
  lease_until timestamptz,
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX capability_conversion_jobs_owner_idx
  ON capability_conversion_jobs (tenant_id, owner_user_id, created_at DESC);

-- Legacy 0323: client create idempotency, owner-scoped, opt-in ('' excluded).
CREATE UNIQUE INDEX capability_conversion_jobs_idempotency_uidx
  ON capability_conversion_jobs (tenant_id, owner_user_id, idempotency_key)
  WHERE idempotency_key <> '';

-- Recovery sweep candidate lookup (addition beyond legacy).
CREATE INDEX capability_conversion_jobs_lease_idx
  ON capability_conversion_jobs (created_at ASC)
  WHERE status IN ('queued','admitted','running','waiting_product','waiting_approval','cancelling');

CREATE TABLE capability_conversion_events (
  tenant_id text NOT NULL,
  job_id text NOT NULL,
  seq bigint NOT NULL CHECK (seq > 0),
  event_kind text NOT NULL CHECK (length(event_kind) BETWEEN 1 AND 64),
  run_id text NOT NULL DEFAULT '',
  task_id text NOT NULL DEFAULT '',
  agent_id text NOT NULL DEFAULT '',
  text text NOT NULL DEFAULT '',
  tool_name text NOT NULL DEFAULT '',
  file_path text NOT NULL DEFAULT '',
  terminal boolean NOT NULL DEFAULT false,
  occurred_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, job_id, seq),
  FOREIGN KEY (tenant_id, job_id)
    REFERENCES capability_conversion_jobs (tenant_id, id) ON DELETE CASCADE
);

-- Addition beyond legacy: append-only lifecycle audit, written in the same
-- transaction as the job mutation.
CREATE TABLE capability_conversion_audit_log (
  id bigserial PRIMARY KEY,
  tenant_id text NOT NULL,
  actor_user_id text NOT NULL,
  action text NOT NULL CHECK (action IN (
    'conversion.job.create',
    'conversion.job.start',
    'conversion.job.cancel',
    'conversion.job.complete',
    'conversion.job.fail'
  )),
  resource_id text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX capability_conversion_audit_log_resource_time_idx
  ON capability_conversion_audit_log (resource_id, created_at DESC);

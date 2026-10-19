-- WP03 interaction resources: lifecycle, activations, leases, operation
-- bindings, cancel tombstones and the per-resource event journal for the
-- Browser-use / Computer-use plugin system (design §7/§9).
--
-- Deliberately NO foreign keys into agent_runs/agent_calls: the run ledger
-- stays the invocation authority and interaction_operation_bindings references
-- it only by (authority_domain, node_id, invocation_id) text. Coupling the two
-- ledgers' row lifecycles would make ledger compaction order-dependent.
CREATE TABLE interaction_resources (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  workspace_id text NOT NULL,
  owner_account_id text NOT NULL,
  node_id text NOT NULL,
  kind text NOT NULL,
  -- Physical surface exclusivity key (§9.2): desktop-class resources share
  -- `node + OS user session + desktop`; isolated browser runners are NULL
  -- because the instance itself is the exclusive unit.
  exclusivity_key text,
  -- Trusted launch recipe (TrustedResourceSpec snapshot): how the provider
  -- (re)launches this resource. The live per-activation binding is derived
  -- from this spec plus the current activation, never stored separately.
  launch_spec jsonb NOT NULL,
  status text NOT NULL,
  status_reason text,
  -- Monotonic control counter; raised on revoke/transfer/pause-stop so stale
  -- node-side tokens are rejected by comparison, not by revocation lists.
  fence bigint NOT NULL DEFAULT 0,
  -- Desktop-class re-grant gate: set when a lease on the surface dies
  -- unexpectedly, cleared only after the old instance is confirmed quiescent.
  quiescent_pending boolean NOT NULL DEFAULT false,
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT interaction_resources_kind CHECK (kind IN ('browser', 'computer')),
  CONSTRAINT interaction_resources_status CHECK (
    status IN ('requested', 'provisioning', 'ready', 'active',
               'draining', 'closed', 'unavailable', 'quarantined')
  )
);
CREATE INDEX interaction_resources_owner_idx
  ON interaction_resources (owner_account_id, kind, status);
CREATE INDEX interaction_resources_exclusivity_idx
  ON interaction_resources (exclusivity_key)
  WHERE exclusivity_key IS NOT NULL
    AND status IN ('ready', 'active', 'draining');

-- One current activation per resource (§9.1); reopening after close starts a
-- new generation. `host_launch_generation` distinguishes "same logical
-- activation, host relaunched it" from a genuinely new activation.
CREATE TABLE interaction_activations (
  id text PRIMARY KEY,
  resource_id text NOT NULL REFERENCES interaction_resources(id),
  generation bigint NOT NULL,
  host_launch_generation bigint NOT NULL DEFAULT 1,
  status text NOT NULL,
  created_at timestamptz NOT NULL,
  closed_at timestamptz,
  CONSTRAINT interaction_activations_status CHECK (
    status IN ('starting', 'ready', 'active', 'draining', 'closed', 'failed')
  ),
  CONSTRAINT interaction_activations_generation UNIQUE (resource_id, generation)
);
CREATE UNIQUE INDEX interaction_activations_one_current
  ON interaction_activations (resource_id)
  WHERE status IN ('starting', 'ready', 'active', 'draining');

-- §9.2: one writable lease per activation; surface exclusivity is enforced at
-- acquire time by checking active leases of resources sharing the same
-- exclusivity_key inside one transaction — never in process memory.
CREATE TABLE interaction_leases (
  id text PRIMARY KEY,
  resource_id text NOT NULL REFERENCES interaction_resources(id),
  activation_id text NOT NULL REFERENCES interaction_activations(id),
  holder_kind text NOT NULL,
  holder_run_id text,
  controller_account_id text,
  mode text NOT NULL DEFAULT 'agent',
  fence bigint NOT NULL,
  deadline_at timestamptz NOT NULL,
  status text NOT NULL,
  revoked_reason text,
  created_at timestamptz NOT NULL,
  released_at timestamptz,
  revoked_at timestamptz,
  CONSTRAINT interaction_leases_holder CHECK (
    (holder_kind = 'run' AND holder_run_id IS NOT NULL) OR
    (holder_kind = 'controller' AND controller_account_id IS NOT NULL)
  ),
  CONSTRAINT interaction_leases_mode CHECK (mode IN ('agent', 'human', 'paused')),
  CONSTRAINT interaction_leases_status CHECK (
    status IN ('active', 'released', 'expired', 'revoked')
  )
);
CREATE INDEX interaction_leases_resource_idx ON interaction_leases (resource_id, status);
CREATE INDEX interaction_leases_deadline_idx ON interaction_leases (status, deadline_at);

-- §9.3: dedupe key (authority_domain, node_id, invocation_id) is UNIQUE and
-- every row binds its argsDigest; same key with a different digest is a
-- protocol violation, not a retry. `unknown` is a preserved terminal-ish
-- state: never retried blind, only resolved by journal reconciliation.
CREATE SEQUENCE interaction_operation_queue_seq AS bigint;
CREATE TABLE interaction_operation_bindings (
  id text PRIMARY KEY,
  authority_domain text NOT NULL,
  node_id text NOT NULL,
  invocation_id text NOT NULL,
  run_id text NOT NULL,
  resource_id text NOT NULL REFERENCES interaction_resources(id),
  lease_id text NOT NULL REFERENCES interaction_leases(id),
  fence bigint NOT NULL,
  args_digest text NOT NULL,
  kind text NOT NULL,
  state text NOT NULL,
  state_reason text,
  queue_seq bigint NOT NULL DEFAULT nextval('interaction_operation_queue_seq'),
  deadline_at timestamptz NOT NULL,
  enqueued_at timestamptz NOT NULL,
  dispatched_at timestamptz,
  executing_at timestamptz,
  settled_at timestamptz,
  receipt jsonb,
  CONSTRAINT interaction_operation_bindings_dedupe
    UNIQUE (authority_domain, node_id, invocation_id),
  CONSTRAINT interaction_operation_bindings_kind CHECK (kind IN ('action', 'wait', 'close')),
  CONSTRAINT interaction_operation_bindings_state CHECK (
    state IN ('accepted', 'dispatched', 'executing', 'awaiting_verification',
              'settled', 'unknown', 'archived')
  )
);
CREATE INDEX interaction_operation_bindings_queue_idx
  ON interaction_operation_bindings (resource_id, queue_seq)
  WHERE state = 'accepted';
CREATE INDEX interaction_operation_bindings_lease_idx
  ON interaction_operation_bindings (lease_id, state);

-- §9.4: high-priority cancel channel. A tombstone blocks the control epoch
-- it killed: operation-scoped stones that one operation, lease-scoped stones
-- that exact lease, resource-scoped stones every lease at or below the
-- recorded fence (a lease granted at a higher fence is fresh work). It is
-- written in its own transaction and can never be blocked by a busy
-- interaction queue.
CREATE TABLE interaction_cancel_tombstones (
  id text PRIMARY KEY,
  operation_id text REFERENCES interaction_operation_bindings(id),
  resource_id text REFERENCES interaction_resources(id),
  lease_id text REFERENCES interaction_leases(id),
  resource_fence bigint NOT NULL DEFAULT 0,
  reason text NOT NULL,
  created_at timestamptz NOT NULL,
  CONSTRAINT interaction_tombstone_scope CHECK (
    operation_id IS NOT NULL OR resource_id IS NOT NULL OR lease_id IS NOT NULL
  )
);
CREATE INDEX interaction_tombstones_resource_idx
  ON interaction_cancel_tombstones (resource_id, created_at);
CREATE INDEX interaction_tombstones_lease_idx
  ON interaction_cancel_tombstones (lease_id, created_at);

-- Monotonic per-resource audit journal (append-only, never a lock authority).
CREATE TABLE interaction_resource_events (
  resource_id text NOT NULL REFERENCES interaction_resources(id),
  seq bigint NOT NULL,
  type text NOT NULL,
  payload jsonb NOT NULL,
  occurred_at timestamptz NOT NULL,
  PRIMARY KEY (resource_id, seq)
);

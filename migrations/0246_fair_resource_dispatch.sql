-- Shared provider/tool admission. Active work is released by receipts, never wall-clock expiry.
CREATE TABLE resource_dispatch_policy (
  resource text PRIMARY KEY, capacity integer NOT NULL CHECK(capacity>0),
  actor_capacity integer NOT NULL CHECK(actor_capacity>0), serial bigint NOT NULL DEFAULT 0
);
CREATE TABLE resource_dispatch_actors (
  resource text NOT NULL, actor text NOT NULL, served bigint NOT NULL DEFAULT 0,
  PRIMARY KEY(resource,actor)
);
CREATE TABLE resource_dispatch_queue (
  id text PRIMARY KEY, resource text NOT NULL, actor text NOT NULL,
  state text NOT NULL CHECK(state IN ('queued','active')), expires bigint NOT NULL
);
CREATE INDEX resource_dispatch_queue_resource ON resource_dispatch_queue(resource,state,actor,expires,id);

CREATE TABLE resource_run_dispatch_fairness (
  actor text PRIMARY KEY, served_at timestamptz NOT NULL
);

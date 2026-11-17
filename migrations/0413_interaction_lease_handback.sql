-- Preserve the actual continuation, if any, across browser control transfers.
ALTER TABLE interaction_leases
  ADD COLUMN call_scoped boolean NOT NULL DEFAULT false CHECK (NOT call_scoped OR holder_kind = 'run'),
  ADD COLUMN interrupted_lease_id text REFERENCES interaction_leases(id)
    CHECK (interrupted_lease_id IS NULL OR holder_kind = 'controller');

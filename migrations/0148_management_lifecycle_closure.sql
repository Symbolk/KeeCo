-- R05 (§27): management lifecycle closure.
--
-- intent_digest: the idempotency key binds the FULL operation content —
-- kind, target installation, control version, configuration asset digest.
-- A replay under the same key with different content is rejected instead of
-- returning the original outcome for a different intent.
--
-- last_progress_at: durable liveness evidence for the owning fence. Every
-- phase transition refreshes it; recovery claims an unsettled foreign-owner
-- operation ONLY when this timestamp is stale past the claim TTL — a live
-- process's in-flight operation is never mistaken for process residue.
--
-- adopted: set by the recovery path's liveness-evidenced ownership CAS. An
-- adopted row settles without the control-version compare (the original
-- holder's version window is long gone; the row must not stay unsettled
-- forever) — but only success outcomes that passed the live CAS or any
-- failure outcome under the adopting fence may land.

ALTER TABLE plugin_management_operations
  ADD COLUMN intent_digest text,
  ADD COLUMN last_progress_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN adopted boolean NOT NULL DEFAULT false;

CREATE INDEX plugin_management_operations_unsettled_liveness
  ON plugin_management_operations (last_progress_at)
  WHERE settled_at IS NULL;

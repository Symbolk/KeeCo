-- Fence an owner before disposing its Cordis Fibers. The eligibility check
-- and transition share the Run admission scope lock; a release receipt follows
-- only after resource disposal actually completes.
ALTER TABLE plugin_composition_owners
  DROP CONSTRAINT plugin_composition_owners_state_check;

ALTER TABLE plugin_composition_owners
  ADD CONSTRAINT plugin_composition_owners_state_check
  CHECK (state IN ('preparing', 'active', 'draining', 'releasing', 'released', 'release_failed'));

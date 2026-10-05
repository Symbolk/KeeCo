-- A draining owner stops new Run admission while retaining its lease and
-- ability to finish Runs already bound to this exact publication.
ALTER TABLE plugin_composition_owners
  DROP CONSTRAINT plugin_composition_owners_state_check;

ALTER TABLE plugin_composition_owners
  ADD CONSTRAINT plugin_composition_owners_state_check
  CHECK (state IN ('preparing', 'active', 'draining', 'released', 'release_failed'));

# Historical migration fixtures

These former Matter commands exist only for creating pre-retirement evidence in
isolated migration tests. Production uses @keeco/legacy-history, which has no
writer or execution authority. Migration 0255 preserves original rows in place
and prevents writes outside explicit account erasure.

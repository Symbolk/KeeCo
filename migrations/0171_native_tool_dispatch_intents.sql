-- The existing native dispatch ledger owns tool effects, including unknown
-- effects. Preserve immutable invocation evidence for receipt replay and UI
-- projection; this does not create a second call or execution authority.
ALTER TABLE agent_call_correlations ADD COLUMN IF NOT EXISTS intent JSONB;

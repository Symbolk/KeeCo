# Collaboration context and compaction implementation plan

**Goal:** Make collaboration history and manual compaction affect real subsequent model inputs, preserving original records, authorization and durable execution semantics.

**Architecture:** Collaboration owns public-history snapshots and compaction projections in PostgreSQL. Agent runtime consumes a server-private context-reader port, persists only a digest-bound reference and checks it at admission, model assembly and dispatch. API and worker compose the same reader. Existing call intents remain immutable; a newly created model call uses the latest valid projection of its accepted snapshot.

**Tech stack:** Existing strict TypeScript packages, PostgreSQL, official Cordis application composition, unchanged frontend.

## Implementation

1. Add a generic run context reference/reader port to agent-runtime; bind references into idempotency and persisted input. Missing, foreign or revoked context fails closed. Keep raw browser submissions unable to supply this private field.
2. Add collaboration public-context items derived from committed message and run events. Snapshot them atomically when creating an outer run; do not import private native reasoning, model credentials or other collaboration data. Read source messages through their withdrawal state.
3. Add an additive migration for outer snapshots and durable compaction projections. Save projection and lifecycle events in one transaction; idempotent same-source requests return the prior cycle. Bounded deterministic excerpts are identified as excerpts, not semantic/model summaries; only actual reductions produce completed/drop events. Empty/already compacted views return unchanged.
4. Wire original compact command and context-aware submissions to the domain service. Current members may read shared history; the native context reference remains bound to the accepted outer owner and scope. Recheck membership and source integrity on each model assembly and dispatch. Preserve already-recorded model-call inputs, raw messages and results.
5. Test memory and isolated PG: exact model request differences, no-op/repeat, concurrent writes, restarted services, revoked members, withdrawn messages, digest tampering, foreign scope, missing provider, and compaction during an approval wait followed by independent worker continuation. Use original WS protocol and readonly frontend baselines.
6. Run relevant integration tests and npm run check; record failures and separate follow-up checks accurately. No commit, publishing or cutover.

Legacy-policy follow-up: readonly inspection of `backend/internal/modules/orchestration/service/entry_context_policy.go` proves isolated excludes conversation history while explicit retains it and excludes automatic external context. Seal this policy in the snapshot, forward HTTP/WS/plan confirmation, reject unknown wire values, preserve default/smart idempotency, and test isolation across restart without dropping membership checks. This is required before the history increment is delivered.

The full migration goal remains unchanged. This increment does not complete runtime-session navigation, single-agent plan selection, self-service publication, external ecosystem acceptance or historical data cutover.

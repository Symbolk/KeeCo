# Real collaboration observation projections

Continue the full S0–S4 migration. Replace fixed empty activity history and zero
usage responses with reads backed by native execution and billing authority.

- Preserve original frontend contracts read-only. Usage includes the current
  user's terminal outer runs; active runs are excluded. History exposes latest
  safe public activity versions, newest first, with sequence/identity cursors.
- Prove inner-run membership through persisted outer references and queued events,
  including historical retries, continuations and Agent branches. Require matching
  tenant/workspace and execution principal. Do not join by request-key prefixes.
- Correlate billed requests with exact native attempt IDs. Include durable usage
  outbox entries, prefer the primary ledger on replay, and never double count.
  Keep unpriced/unmetered facts explicit; do not sum different currencies or round
  unsafe integers to fit the original numeric DTO.
- Build idempotent public call-state activity projections in the existing durable
  collaboration event log. Serialize projection reads/writes with its existing
  transaction lock. Never expose raw model reasoning, tool arguments, receipts,
  provider errors or credentials. Projection failure cannot control execution.
- Expose canonical `/api/v1` handlers with thin old aliases. Enforce active
  membership and tenant scope inside the read adapter, not merely at login.
- Connect current run snapshots and live events to the same public projection;
  keep hot windows bounded and cold history pageable. API restart must preserve
  activity IDs/revisions and billing totals. No new execution authority or timer.
- Verify actual production model calls, owner/member isolation, terminal filters,
  retries/multiple branches, usage outbox replay, projection races, pagination,
  restart and dependency failure. Run required repository gates and retain all
  broader migration gaps, including resource history and full plugin displays.

Original parser verification found that run-scoped analysis is invalid. Model
activities must use their durable native task identity and step coordinates;
run-scoped tool activities retain the original wire contract. Verify the first
model call as well as a compacted window, and retain active calls across compaction.

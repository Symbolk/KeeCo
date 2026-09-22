# Entry plan atomic admission

Continue full S0–S4 migration. This increment restores the original plan-head and reviewed-admission boundary; it does not complete all entry-plan options.

1. Serialize draft append and plan admission with the existing collaboration event transaction lock. Recheck supersedes against the actual head under that lock; competing drafts return a conflict rather than a unique-key exception.
2. Atomically validate the exact plan and its current head, insert the outer run with its context snapshot and events, and persist the confirmation receipt. Start native execution only after commit. Replay already accepted historical revisions for their original owner without resolving a different publication.
3. Preserve normalized original draft request digests with an additive migration. Exact draft retries survive later revisions or resolver outages; changed requests conflict. Historical null digests remain null, while old plans and accepted receipts remain readable and replayable.
4. Reject client planRef on public run.start/message.send/input.append before any message, continuation or execution effect. Keep the native HTTP strict schema and the original plan.confirm path.
5. Verify memory and isolated PostgreSQL contracts, actual lock waiters in both edit/confirm orders, failed receipt transaction rollback, acknowledgment loss before native start, concurrent owners, historical data upgrade and original WebSocket/HTTP contracts. Run full checks and preserve accurate results and all broader migration gaps.

Deployment must stop old plan-writing processes before the new protocol takes authority: old versions neither take the draft/admission lock nor commit the run and receipt atomically. Apply migration 0099 before starting the new version. Do not rewrite applied migration 0068 or automatically fill historical request proofs. This task changes and tests code; it does not deploy or cut over production.

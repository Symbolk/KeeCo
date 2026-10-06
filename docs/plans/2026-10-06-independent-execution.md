# Independent backend execution repair

User requirement: shared business data must not turn independent API services into a worker cluster. New work executes in the backend that accepts it. Reading or reconnecting never transfers execution. Existing runtime.authority identifies a logical service, survives restart and can move between hosts; no machine-derived identity or new secret is introduced.

Implementation and acceptance:

1. Persist execution ownership at admission. Scope every execution/recovery scan, including automation, workflows, sessions, delivery and channel messages. Preserve shared reads. An idle historical session may adopt the accepting service on an explicit submission; an active session cannot silently change service. Fence simultaneous processes using the same logical authority. Unowned historical work is not automatically adopted.
2. Bound unavailable-sender retries. Fence message receipts by attempt. Do not replay expired sends with uncertain external outcomes. Preserve evidence and make uncertain outcomes visible as terminal failures requiring reconciliation.
3. Keep MCP input and its execution in the same service; test both registries and execution isolation. Preserve durable tool approvals. Avoid adding another distributed decision transport.
4. Check the complete release migration manifest and required current columns. Fail startup before mounting background work on an incompatible schema. Expose release identity from a generated manifest.
5. Build an immutable, reproducible complete release from an explicit source snapshot; rehearse migration, then migrate both stopped services and restart each with distinct existing logical authorities. Record backup, source/artifact hashes and actual launch targets.
6. Run isolated PostgreSQL tests with two scoped pools, restart recovery, an unscoped/old consumer, channel regression tests, and API tests. Verify 8080 end to end as far as available authentication permits; report any remaining verification gap explicitly.

Alternatives rejected: disabling one service would defeat independent operation; separating all business databases would lose requested data sharing; adding machine-bound tokens would not establish the correct execution model. Durable pending records remain recovery evidence and per-session input ordering, not a cross-service dispatch contract.

No historical pending external message will be resent to validate this change. Old unowned work requires explicit resubmission or a deliberate migration decision. Shared read models and WebSocket replay remain available.

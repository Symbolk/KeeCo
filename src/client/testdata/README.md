# Frozen contract goldens

Behavioral baselines captured from the retired Go backend of
TongminLAIC-AI-Platform, copied unchanged so the migrated client tests keep
replaying the authoritative traces:

- `agent-spec-contract.golden.json`, `canonical-agent-spec.golden.json` —
  agent spec contract snapshots (was
  `backend/internal/modules/agent/domain/testdata/`)
- `agent_execution_golden_trace.json` — authoritative Agent execution trace
  (was `backend/internal/modules/orchestration/service/testdata/`)

They are inputs to `shared/agentLifecycle/schema.test.ts` and
`shared/api/collaborationRuntime.test.ts`, not executable content. When the
KeeCo Node runtime becomes the authority for these contracts, regenerate
the goldens from it and update this note.

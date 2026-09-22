# Model selection through execution

Continue the full migration by making explicit model choices executable. Reuse the existing execution binding authority, model catalog authorization and API/worker dispatch. Do not introduce a second model router or widen an installed Agent's published model closure.

1. Accept an identifier on native Run and collaboration submissions. Treat it as a choice, never a grant. Include explicit choices in idempotency semantics while preserving digests for historical requests without a choice.
2. Resolve plan choices before saving the plan, capturing the exact catalog ID and model semantic digest in digest-covered content. Confirm against current permissions and those original facts. Old model-bearing plans without a pin must be redrafted rather than silently rebound.
3. Persist the selected model with the outer run before native admission. Continuations and crash recovery inherit it. Validate published branch model constraints before admitting the outer run.
4. Validate HTTP/WS inputs and reject changes to a waiting run's model instead of silently ignoring them. Never accept client-authored expected pins.
5. Verify alternate model execution, denied choices, publication constraints, drift, idempotency and recovery in authority, collaboration, HTTP and independent worker tests. Run the full engineering and read-only frontend/coverage gates.

Runtime modes, parameter/thinking/speed compilation, selected plugins/references, original-page journeys and full S0–S4 remain required follow-up scope. This increment does not declare them complete.

## Follow-up evidence from the original implementation

Read-only comparison found that `orchestration/integration/eino/model_capabilities.go` maps `standard` to canonical `reasoning.effort=medium`, preserves explicit parameter overrides, and passes `execution.speed` to the Gateway parameter-profile compiler. `mode_model.go` carries both selected values and the profile revision. The Gateway's `provider_bridge.go` compiles those values against advertised controls/bindings and compatibility rules; it does not blindly forward a speed string to every provider. Node currently has no equivalent parameter-profile compiler. Implement and pin that authority before claiming thinking/speed preferences work, then connect persisted collaboration defaults to the same compiler.

The original planned-mode controller persists plan/compile/execute/check/result phases, at most eight unique milestones with acceptance conditions, per-step model/tool receipt references, and bounded replanning that preserves completed work. A native implementation must persist those transitions on the existing Run/Call authority and recover each receipt without repeating side effects. Merely selecting a catalog descriptor or injecting one planning prompt cannot establish mode compatibility.

# Agent protocol

Shared, versioned model and Context contracts plus their pure integrity checks.
This package has no execution loop, store, model HTTP client, identity service,
memory provider, lifecycle host or application composition.

It owns neutral messages/tool declarations, model invocation facts, ContextPack,
reference/history adoption envelopes, budget/counting contracts and input-size
measurement. A recorded principal or source digest is evidence, never a grant;
the current authority is supplied by the caller at dispatch. The dispatch guard
still checks input integrity before and after that asynchronous authority check.

Model adapters, Context and execution engines consume these contracts directly.
The legacy exports in `@keeco/agent-runtime` refer to the same declarations and
error classes for existing callers; their implementations live here. Persisted
versions, digests and wire shapes have not changed in the package extraction.

Do not add driver state transitions, tool execution, database ownership or
provider-specific serialization here. `check-boundaries.mjs` rejects direct and
transitive dependencies, including type-only imports, back into those components.

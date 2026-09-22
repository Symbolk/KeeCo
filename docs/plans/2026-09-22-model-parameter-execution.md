# Model parameter execution

Continue the full S0–S4 migration. This increment consumes the original model
catalog's `protocolCapabilities[protocol].parameterProfile` directly in Node, without
changing the frozen frontend or depending on the old runtime.

1. Validate bounded, declarative profiles and scalar selections. Compile only
   protocol-specific parameter destinations after native request serialization;
   preserve prompts, models, tools, routing and credentials. Support defaults,
   mappings, body/header/query targets and forced-tool compatibility rules.
2. Seal the profile digest separately from existing route semantics. Plans,
   native admission, continuation, dispatch and the final gateway resolution
   must detect changes even when a profile revision string is reused. Preserve
   historical no-profile bindings and their digests.
3. Pass explicit parameters through the existing submission authority and
   durable binding, with request idempotency and server-owned plan references.
   Profile defaults must have observable provider effects; unsupported explicit
   controls must refuse instead of being silently ignored.
4. Verify actual HTTP requests, malformed and unsafe profiles, profile drift,
   JSONB/restart stability and the API/worker composition. Run the required
   repository checks and record their actual results.

Persisted collaboration preferences, thinking/speed compilation, runtime-mode
executors, plan plugins/references, original-page acceptance and S4 data/cutover
work remain part of the full goal until implemented and verified.

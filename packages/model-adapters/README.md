# Model adapters

Concrete protocol implementations for `@keeco/agent-protocol` ModelClient:
OpenAI Chat/Responses, Anthropic Messages, Gemini, the protocol catalog and
native passthrough planning. Development echo/scripted clients live here too.

This package owns HTTP/SSE framing, provider parameters, native payload handling,
cancellation, recovery and provider error normalization. It does not import an
execution engine, Memory or Context implementation. Credentials are supplied to
an adapter by its caller; production selection, authorization, quota, accounting
and traces remain in `@keeco/model-gateway`.

Adapters retain the neutral dispatch guard on every HTTP attempt. Moving them
does not bypass ContextPack integrity, source revocation, budget or caller
cancellation checks. Unsupported modality/protocol conversions still fail
explicitly; native passthrough is not translated into text-only messages.

The former `agent-runtime/src/execution/providers` implementations have moved
here. Existing public runtime exports are aliases; new callers import this
package directly. No database or saved-call migration is required.

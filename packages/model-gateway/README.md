# Model Gateway context capacity

Gateway owns model authorization, the selected route and credential access. Context owns input
selection; adapters own protocol encoding. No component uses JSON byte sizes as billed tokens.

`ContextBudgetPolicy.counter` is the existing local counting extension point. Local counters have
priority. The same API and worker composition can also opt into provider counting from YAML:

```yaml
modelGateway:
  contextBudget:
    providerCountingBaseUrls:
      - https://api.openai.com/v1
    countingTimeoutMs: 5000
    reservedOutputTokens: 4096
```

An entry must match the catalog provider base (trailing slashes are ignored). This is explicit
consent for an additional transmission of the selected input to that provider. It does not grant
access to a model or source, choose a route, send input to a third-party tokenizer, or enable
counting by default. The operator must confirm that the provider implements the count endpoint;
protocol compatibility alone does not promise it. Query strings, embedded credentials and
fragments are rejected in the YAML allowlist. Planning output reservation never overrides ordinary
generation length. Explicit bounded background calls retain their separate output limit.

Supported endpoints:

- OpenAI Responses: `POST /v1/responses/input_tokens`.
- Anthropic Messages: `POST /v1/messages/count_tokens`.

Count and generation share the instruction/message/tool converters and parameter compiler,
including structured output settings. Sampling controls are omitted from the count payload.
Counting uses the same selected provider, current credential and dispatch source validation.
Catalog model/route/grants are rechecked at both transmissions without selecting a replacement
route. Provider disablement, source withdrawal, input changes and capability drift prevent
generation after a count. Credential rotation is reread and may proceed on the unchanged route.
Redirects are refused. Count failures do not enter automatic generation retries.

Count method, precision and preflight duration are recorded in the existing ContextBudget trace.
Generation usage remains the provider's returned usage; a preflight count is not billed usage or
a new model completion. The timeout covers the counting operation, including credential reads.

Anthropic documents its count as an estimate. Its `precision: estimate` yields `unknown` /
`count-estimated`, and cannot satisfy a strict `ModelCallBudget`. No invented error interval turns
it into a capacity guarantee. OpenAI's input count is used as provider-supplied bounded evidence.
Unknown model capacity or absent output reservation also remains unknown. A proven excess fails
before generation; required input is never silently truncated. Unsupported protocols remain
uncounted unless a local counter is supplied. A strict background call refuses unverifiable
capacity instead of bypassing its budget.

This integration covers catalog-backed `ModelClient` dispatch and ad-hoc calls, including the
API/worker agent bridges. Raw native gateway passthrough, offline tokenizer coverage, actual
provider quality/cost benchmarks and capacity-driven task staging remain separate work. Local
development configuration is unchanged; regression tests use loopback providers and isolated PG.

Protocol references: [OpenAI input counting](https://developers.openai.com/api/docs/guides/token-counting)
and [Claude token counting](https://platform.claude.com/docs/en/build-with-claude/token-counting).

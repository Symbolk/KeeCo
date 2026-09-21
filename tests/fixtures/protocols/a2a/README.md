# Independent A2A peer fixture (P25b round 3, task item 3)

`peer-server.mjs` is an **independent** A2A 1.0 peer: it is assembled exactly
the way the official SDK's own server samples are — `DefaultRequestHandler` +
`InMemoryTaskStore` + `AgentExecutor` behind `JsonRpcTransportHandler` on
`node:http` — and imports **nothing from KeeCo**. Only `@a2a-js/sdk` and
node builtins. Wire compatibility with this peer is therefore evidence about
the protocol, not about shared local helpers.

Consumed by `tests/a2a-independent-interop.test.ts` (both directions, real
HTTP). The `seen` record it returns (`methods`, `auth`, `messages`) is the
observed-wire log the assertions pin.

## Recorded interop facts (@a2a-js/sdk 1.2.0)

Verified 2026-09-19 against the version installed in this repository's
`node_modules` (check `package.json` / lockfile for the exact pin).

### Wire method names — PascalCase (A2A 1.0)

The JSON-RPC method names on the wire are **PascalCase**, verified from the
peer's raw request log:

| Wire method            | Emitted by (official client surface)                      |
| ---------------------- | --------------------------------------------------------- |
| `SendMessage`          | `client.sendMessage` (blocking or `returnImmediately`)    |
| `SendStreamingMessage` | `client.sendMessageStream` (SSE response)                 |
| `GetTask`              | `client.getTask`                                          |
| `ListTasks`            | `client.listTasks`                                        |
| `CancelTask`           | `client.cancelTask`                                       |
| `SubscribeToTask`      | (declared by the protocol; not exercised by this fixture) |

### Text parts on the wire vs. in memory

The A2A 1.0 proto `oneof` serializes a text part as `{"text": "…"}` on the
wire. The SDK's **in-memory** shape (`{content: {$case: 'text', value}}`) is
what the SDK hands to `fromJSON`/executors and what `toJSON` produces FROM —
raw JSON-RPC bodies must use the wire form, not the internal one. (Same
finding as the P25b recovery suite.)

### Envelope and type differences worth recording

- `SendMessage` answers with the task **wrapped**: `{"result": {"task": …}}`;
  `GetTask`/`CancelTask` return the task object directly; `ListTasks` answers
  `{"result": {"tasks": […]}}`.
- Task-state enums arrive on the wire as **proto names** (`"TASK_STATE_COMPLETED"`),
  while the official client surfaces numeric enum values internally.
- `JsonRpcTransportHandler.handle(body, context)` takes **two** arguments in
  1.2.0 — the per-request event bus is created internally; do not pass one.
- Streaming replies come back from `handle` as an **async generator**, which
  the HTTP layer must write as SSE frames.
- The executor's `cancel()` resolving is what lets the handler answer
  `CancelTask` with `TASK_STATE_CANCELED` for a live task (verified in
  two-phase mode: first message leaves the task `WORKING`, `CancelTask` then
  observes `TASK_STATE_CANCELED`).
- `ServerCallContext({state: new Map()})` is the context constructor; the
  KeeCo bridge parks the authenticated principal in that state bag under
  `A2A_PRINCIPAL_STATE_KEY` — a local convention, not an SDK feature.

### Authentication convention used by the fixture

With `bearer` set, the fixture enforces the exact `Authorization` header and
answers anything else with the JSON-RPC error envelope `{"code": -32091}` —
the same convention the KeeCo bridge uses for unauthenticated callers
(`A2A_SERVER_ERROR.AUTH_REQUIRED`).

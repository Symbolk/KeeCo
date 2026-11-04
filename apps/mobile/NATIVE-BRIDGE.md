# Native Bridge Contract (v1.0)

The platform-neutral seam between the mobile UI container and the trusted
native host. One contract, both platforms: Android (WebView +
`addJavascriptInterface`/Capacitor plugin) and iOS (WKWebView +
`WKScriptMessageHandler`). The wire shape, validation, version negotiation,
failure taxonomy, deadlines, cancellation and stream semantics live in
`src/native-bridge.ts` (browser-safe client half) and
`host/native-bridge-host.ts` (trusted host half) — a platform shell implements
neither, it only moves envelopes.

Ownership: shared TS contract and host seam are owned by the Android/shared
task; `apps/mobile/ios/**` is owned by the iOS task. Adopting the contract is
importing these modules and wiring the shim below — no iOS-side protocol
invention.

## Carrier (what the native shell injects)

The shell injects exactly one object into the app's JS context (bundled app
content only — never a remote page):

```ts
window.__keecoNativeBridge = {
  request(envelope: MobileNativeRequestEnvelope): Promise<unknown>, // required
  cancel?(requestKey: string): void,                                // recommended
  onEvent?(listener: (event: MobileNativeEventEnvelope) => void): () => void // for streams
};
```

- `request` sends one request envelope and resolves the response envelope.
- `cancel` asks the host to stop the request with that correlation key.
  Without it, aborts are still reported — the client just never claims the
  host was notified (a throwing `cancel` likewise reports "no cancel channel";
  it never surfaces its Error).
- `onEvent` registers a stream listener and returns its unsubscribe function.
  It must support concurrent listeners; if the native side has a single
  callback slot, the shim multiplexes (see below). It may invoke a listener
  synchronously during registration — the client is built for that.

The client always invokes carrier methods AS METHODS so the carrier keeps its
receiver (`this`). A shim that destructures or re-binds them breaks streams.

String-only channels (e.g. `evaluateJavascript` / `postMessage` bodies): shim
both directions with `JSON.stringify` / `JSON.parse` and route by the parsed
`kind` (`request` in, `result`/`failure`/`event` out).

## Envelopes

Request (UI → host):

```json
{
  "kind": "request",
  "protocol": { "major": 1, "minor": 0 },
  "key": "nb-0f1e2d3c4b5a69788796a5b4c3d2e1f0",
  "operation": "host.describe",
  "payload": null,
  "afterCursor": null
}
```

- `key`: correlation key minted by the client (`nb-` + 8–64 hex). Never an
  entity ID, never a secret.
- `operation`: bounded vocabulary, currently `host.describe` (request/response),
  `host.events` (stream-only; `request()` refuses it and `stream()` refuses
  everything else), and — since v1.1 (phase 5a, 2026-10-23) — the
  trusted-account request operations `account.bootstrap` /
  `account.current`, forwarded by the host to the trusted engine entries of
  the same names with payloads validated exactly as specified below. Adding
  an operation is a protocol minor bump adopted by every host.
- `payload`: plain object or null under a STRICT per-operation schema —
  `host.describe` and `account.current` take NO payload; `account.bootstrap`
  takes null or `{ "userAgent": string (≤256) }` and nothing else;
  `host.events` takes null or
  `{ "topic": string (1..128) }` and nothing else. Unknown fields are refused
  by both ends; there is no generic passthrough. Response shapes are typed
  per operation too: a `host.describe` result that is not a valid host
  description refuses `mobile_bridge_response_invalid` instead of being
  returned. An `account.*` result is the trusted engine's sanitized account
  view (TRUSTED-ABI.md §4); an engine refusal maps to
  `mobile_bridge_operation_failed` with a FIXED per-code detail — engine
  failure text, tokens and identity data beyond the sanitized view never
  cross. A host with no live trusted engine, or one whose readiness has not
  converged, answers the honest `mobile_bridge_operation_unavailable`.
- `afterCursor`: stream resume only; opaque host-issued cursor
  (`^[A-Za-z0-9._:-]{1,128}$`). Refused client-side before the wire if mangled.
- Every envelope is bounded to 256 KiB measured in UTF-8 bytes, enforced
  SYMMETRICALLY: outbound requests, inbound responses, inbound events and
  host-answered results. Unserializable bodies (cycles, BigInt, functions) are
  typed failures on every path, never raw exceptions.

Response (host → UI), either:

```json
{ "kind": "result",  "protocol": { "major": 1, "minor": 0 }, "key": "nb-…", "result": { … } }
{ "kind": "failure", "protocol": { "major": 1, "minor": 0 }, "key": "nb-…",
  "failure": { "code": "mobile_bridge_operation_unavailable", "detail": "…" } }
```

For stream operations the `result` of a successful request is the ACCEPTANCE:
an object whose `channel` field is an ephemeral `nbc-` generation minted by
the host dispatcher for this subscription:

```json
{
  "kind": "result",
  "protocol": { "major": 1, "minor": 0 },
  "key": "nb-…",
  "result": { "channel": "nbc-9f1e2d3c4b5a69788796a5b4" }
}
```

Event (host → UI, streams only):

```json
{ "kind": "event", "key": "nb-…", "channel": "nbc-…", "cursor": "run-42:17", "done": false, "event": { … } }
```

## Stream semantics (acceptance-first)

Nothing from a stream is exposed until the subscription is ACCEPTED: the
request response must validate (compatible protocol major, successful result
carrying a valid `channel` generation) before any event is delivered and
before `done` can settle the promise.

- Events arriving before acceptance — including one fired synchronously during
  `onEvent` registration — are buffered in a bounded queue and flushed, in
  order, through the identical delivery path only after acceptance. The queue
  is bounded BOTH ways: at most `MOBILE_NATIVE_BRIDGE_MAX_EARLY_EVENTS = 64`
  envelopes, each measured (and required to be serializable JSON and under
  the per-envelope byte bound) BEFORE it is stored, with an aggregate cap of
  `MOBILE_NATIVE_BRIDGE_MAX_EARLY_BYTES = 256 KiB`. A single oversized or
  unserializable early event rejects promptly
  (`mobile_bridge_envelope_too_large`); a flood past the count or aggregate
  bound fails typed (`mobile_bridge_transport_failed`) — both cancel the
  request and deliver nothing. Buffered references are dropped on every
  settlement.
- A failure or protocol-incompatible response discards the queued events and
  rejects with ZERO consumer delivery. An abort that wins the same race
  discards them too.
- After acceptance, every event must carry the SAME `key` AND the acceptance's
  `channel` generation. The channel binds the subscription to the accepting
  host instance and negotiated protocol; it is ephemeral in-memory
  correlation state — never a persisted data entity ID, never an
  authorization credential. Events carry no protocol field: the generation is
  minted under (host instance, negotiated protocol major), so a host speaking
  a foreign major can never produce a validating acceptance — a
  mismatched-protocol event cannot be delivered. An event from an older
  generation or another instance is dropped even when its key matches: a
  matching key alone must never succeed. Only the host dispatcher mints
  channels (one allocator, `newChannel` option, minted BEFORE the handler
  runs and handed to it as a trusted `context` `{ protocol, channel }` so its
  early events are bound to the correct generation); a registered handler
  that tries to supply its own `channel` is refused.
- Each cursor is delivered once. Recent replays are deduplicated (bounded
  window of `MOBILE_NATIVE_BRIDGE_MAX_REMEMBERED_CURSORS = 256`, oldest
  evicted; beyond the window delivery is at-least-once and consumers must be
  idempotent). The resume `afterCursor` is pre-seeded into the dedup window so
  a re-delivered boundary event cannot duplicate across legs.
- A malformed event that claims THIS stream (its `key` matches) is a TERMINAL
  typed failure — the host may believe it already delivered `done`, so
  dropping it silently would hang the subscription forever. Events with a
  foreign or unreadable key are channel noise and are dropped.
- A throwing consumer callback is a terminal typed failure
  (`mobile_bridge_operation_failed`, fixed detail); a throwing unsubscribe or
  cancel callback is isolated and never masks settlement.
- `done: true` ends the stream; the last cursor is the resume point.

Host-side cursor rule: stream handlers MUST scope every cursor they mint to
(host instance, protocol major, operation) — embedding the instance id and
protocol in the cursor string is the straightforward way — so a cursor from
another host instance, an older process or another protocol is refused with
`mobile_bridge_cursor_invalid`, never silently replayed.

## Deadlines

Every request (and every stream idle window) has a deadline:
`MOBILE_NATIVE_BRIDGE_DEFAULT_DEADLINE_MS = 15 000`, overridable per call with
`timeoutMs` (positive integer, or `Infinity` to disable; anything else is a
typed refusal before anything is sent). A stream's deadline is the idle window
between accepted events, reset on each delivery. Expiry answers
`mobile_bridge_deadline_exceeded` and asks the host to cancel — it never
CLAIMS execution stopped ("the host was asked to cancel", or honestly "the
carrier has no cancel channel").

## Protocol negotiation

Client and host each state `{major, minor}`. Different majors → the call is
refused (`mobile_bridge_protocol_incompatible`) on both ends; minors are
additive and the effective minor is `min(client, host)`.

## Failure codes

| code                                  | meaning                                                                        |
| ------------------------------------- | ------------------------------------------------------------------------------ |
| `mobile_bridge_unavailable`           | no carrier exists (every browser/desktop build — the honest default)           |
| `mobile_bridge_protocol_incompatible` | different protocol majors                                                      |
| `mobile_bridge_malformed_envelope`    | envelope failed structural or per-operation schema validation                  |
| `mobile_bridge_envelope_too_large`    | over the 256 KiB control bound (symmetric, all directions)                     |
| `mobile_bridge_unknown_operation`     | operation outside the vocabulary                                               |
| `mobile_bridge_operation_unavailable` | known operation, no native handler registered yet                              |
| `mobile_bridge_operation_failed`      | a registered handler ran and failed (fixed detail)                             |
| `mobile_bridge_cancelled`             | caller aborted; detail states whether the host was notified                    |
| `mobile_bridge_transport_failed`      | the carrier rejected the call, never answered, or flooded pre-acceptance       |
| `mobile_bridge_cursor_invalid`        | host refused a stream resume cursor                                            |
| `mobile_bridge_response_invalid`      | response failed validation for this request (incl. missing channel generation) |
| `mobile_bridge_deadline_exceeded`     | no answer within the deadline; host asked to cancel                            |

`detail` is bounded to 200 characters and is ALWAYS a fixed string produced by
the bridge modules themselves. Native/carrier/handler `Error` messages,
causes, paths and tokens never cross to the UI — a failing handler degrades to
`the native handler for <operation> failed`, a failing carrier to `the native
carrier failed to answer the request`.

## Using the client half (UI bundle)

```ts
import {
  createMobileNativeBridge,
  readNativeBridgeCarrier,
  type MobileNativeHandshake
} from '@keeco/mobile'; // apps/mobile/src/index.js barrel

const bridge = createMobileNativeBridge(); // reads window.__keecoNativeBridge
bridge.available; // false everywhere until a real native shell exists

const handshake: MobileNativeHandshake = await bridge.describe();
// handshake.protocol = { major: 1, minor: 0 }
// handshake.description.capabilities = { local_sqlite: true, … }

const answer: unknown = await bridge.request('host.describe', null, {
  signal: myAbortController.signal,
  timeoutMs: 5_000
});

await bridge.stream(
  'host.events',
  { topic: 'runs' },
  {
    afterCursor: previousOutcome?.lastCursor ?? null,
    onEvent: (event, cursor) => render(event),
    signal: myAbortController.signal
  }
); // → { lastCursor } when the host sends done
```

## Using the host half (trusted side of the shim)

```ts
import {
  createMobileNativeBridgeHost,
  mobileEnvironmentFromNativeDescription,
  type MobileNativeBridgeHost
} from './host/native-bridge-host.js';

const dispatcher: MobileNativeBridgeHost = createMobileNativeBridgeHost({
  capabilities: { local_sqlite: true, private_files: true }, // only what the build truthfully has
  platformLabel: 'ios',
  operations: {
    // 'host.describe' is built in; register handlers for domain operations here.
    // Stream handlers receive (request, context) where context = { protocol,
    // channel }: the dispatcher minted the nbc- generation BEFORE invoking
    // them, so events they emit (even synchronously, before the acceptance
    // resolves) bind to context.channel. Return null or a plain object
    // WITHOUT `channel` — the dispatcher attaches the authoritative one.
  }
});

// native message received → answer with the returned envelope (JSON-stringify if the channel is string-only)
const response = await dispatcher.handle(parsedMessage);

// validated handshake result → environment for tier admission (entry.ts)
import { resolveMobileTier } from './src/entry.js';
const environment = mobileEnvironmentFromNativeDescription(handshake.description, {
  secureContext: window.isSecureContext, // a UI-context fact; the bridge cannot grant it
  online: navigator.onLine
});
resolveMobileTier(environment, 'M1');
```

`mobileEnvironmentFromNativeDescription` refuses invalid descriptions (typed
`MobileNativeBridgeError`), keeps `localBackend: false` and cannot map
`secure_context` — it is not in the capability vocabulary.

## Shim rules

1. Inject the carrier only into bundled app content. Never into remote pages.
2. `request` must be asynchronous; never block the UI thread on native work,
   and never answer from the page itself — the client validates that every
   response matches its own pending correlation key.
3. A vocabulary operation with no real implementation must stay unregistered;
   the dispatcher then answers `mobile_bridge_operation_unavailable`. Do not
   fake handlers, mock results or ship an in-memory stand-in as a capability.
4. The synchronous device bindings (`MobileSqliteBinding`,
   `SecureStorageBinding`, `PrivateFilesBinding`) stay in the trusted core's
   execution domain (unified platform design §11.1). A native host serves them
   behind registered operations of its own; they are not wedged into this
   envelope protocol.
5. No SQL, arbitrary native methods, URLs, paths, raw secrets, entity-ID
   generation or `eval` crosses this bridge. Entity IDs stay owned by the
   backend/trusted host (`@keeco/ids` `newEntityId()`).
6. JS-object shape checks, correlation-key matching and channel-generation
   matching are INTEGRITY checks — crash prevention and request binding, not
   authentication. The authoritative checks are native and stay mandatory:
   verify the frame/origin of every incoming message, inject the carrier only
   into packaged app source, and admit only trusted entries into the host.
   Nothing in this TS contract can substitute for them.

## What stays unavailable

No carrier exists in any current build, so `bridge.available === false` and
every native capability stays unclaimed: `resolveMobileTier` keeps refusing
M1/M2 with the real missing capabilities. That only changes when a real native
shell registers real handlers — this contract is the seam, not a simulation.

## iOS: the next phase, honestly not implemented

The iOS side needs more than wiring this contract, and none of it exists yet:

- An INDEPENDENT trusted portable bundle — not the UI bundle — running the
  domain logic, with native synchronous SQLite and secret ports serviced on a
  serial host queue. This bridge deliberately exposes no generic SQL, path,
  network or secret channel; those facilities are ports behind registered
  operations.
- An explicit lifecycle contract for that bundle: suspend, drain, resume.
- JavaScriptCore lacks `TextEncoder`, `fetch`, `AbortController` and timers,
  so the future bundle ABI must ENUMERATE the facilities the host provides —
  a bundle cannot assume browser/Node globals exist.
- No portable identity bundle exists today: `account-store-sqlite` imports
  the password/store/login-devices/account-identity modules and, transitively,
  Node and `pg`. Export-map tweaks alone will not fix that; the dependency
  closure has to be untangled first.

None of the above is implemented in this slice; it is recorded so the next
phase starts from the truth.

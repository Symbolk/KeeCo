# KeeCo Trusted Engine ABI 1.0 (candidate)

Phase 3, 2026-10-22. **Status: CANDIDATE** — this document and its
implementation are frozen on the Android side of the seam only after the
supervisor's unified verification passes; until then treat every name here as
a proposal under review. Normative single definition site of the vocabulary:
`apps/mobile/src/trusted-abi.ts`. Artifact:
`apps/mobile/dist-trusted/trusted-identity.js`, produced by
`npm run build:trusted -w @keeco/mobile` (graph-verified in the same step: no
Node builtins, no `pg`, no Cordis, pinned `uuid` with its browser-condition
secure-random path). The global's shape is proven at RUNTIME by the bare-VM
test evaluating this exact artifact — the build itself makes no source-shape
claims.

**The iOS names below are provisional and NOT frozen** — the iOS container
adapts to this ABI; it does not define it (see *iOS adaptation*).

## 1. Evaluation and the single global

The native shell evaluates ONLY the closed bundle file — never UI code, never
dev-server URLs, never strings from UI inputs. The bundle is an IIFE with NO
module exports: its single top-level side effect assigns
`globalThis.keecoTrusted` to the bundle object itself. The build sets no
`globalName` wrapper (esbuild's default-export wrapper would publish a
namespace `{ default: … }`, not the bundle), and the host does NO unwrapping —
the evaluated global IS this object:

```js
keecoTrusted = {
  abiVersion: '1.0',          // STRICTLY '<uint>.<uint>', safe-integer components
  install(host): Engine,      // host = { settle(callId, envelope) } — the ONLY member
  utf8: { encode(text): number[] }  // facility-free WHATWG UTF-8 probe (byte values)
}
```

Adoption order: parse `abiVersion` strictly; a major mismatch (either
direction) or any non-conforming string refuses with
`trusted_abi_incompatible` BEFORE `install` runs. After install the host
checks the WHOLE engine surface (abi/state/initialize/invoke/cancel/drain/
suspend/resume/close) — a half-conforming engine is refused outright. Only
then does native drive the engine.

`utf8.encode` exists so any host (even one without typed-array bridging) can
verify the encoding boundary: it must equal WHATWG UTF-8, including lone
surrogates → `EF BF BD` (U+FFFD). The bundle's internal `TextEncoder`
(the shared implementation) also converts non-string inputs exactly like the
WHATWG encoder (`null` → `"null"`, numbers → string form); `encodeInto` is
not claimed.

## 2. Facilities (initialize payload)

`engine.initialize(payload)` is **once-only** — including after a REFUSED
initialize, so a facilities-rejected engine can never be half-initialized by
retry. Payload:

```ts
{
  facilities: {
    crypto: {
      getRandomValues(bytes: Uint8Array): Uint8Array  // WebCrypto-shaped CSPRNG
      sha256Hex(text: string): string                 // lowercase hex
      randomUrlSafeToken(): string                    // 32 bytes, unpadded base64url (43 chars)
    },
    sqlite: {                                          // EXACTLY MobileSqliteBinding
      path: string                                     // read-only, informational
      exclusive: true                                  // must be true or initialize refuses
      execute(sql, params): { read, rows, changes }    // synchronous, single statement
      executeScript(sql): void                         // synchronous, multi-statement
      close(): void
    },
    clock: { now(): number }                           // epoch ms — DRIVES identity expiry
  },
  settings: {
    sessionTtlMs: number      // positive safe integer
    rememberMeTtlMs: number   // >= sessionTtlMs
  }
}
```

At initialize the bundle:

- installs the facility CSPRNG as the realm's `crypto.getRandomValues`
  (only when the realm has none) — `uuid`'s id minting resolves it lazily on
  first use, so every entity id is minted with NATIVE random;
- passes `clock.now` into the identity authority as its clock, so session
  expiry/revocation decisions are deterministic and native-controlled;
- takes over resources fail-closed: if the driver or the identity authority
  fails to open, everything already acquired is released before the error
  crosses — a failed initialize leaks nothing. The raw binding's lifecycle is
  the bundle's responsibility only until the driver takes it over: an OPEN
  failure is redacted the same way (fixed reason, honest release disposition),
  and if the driver could not release the binding either, one native retry is
  made before the redacted error crosses — a still-retained binding is stated
  as retained for the host to retry, never reported released.

Shape violations refuse initialization typed
(`trusted_facility_invalid`, fixed reason string — never facility data).
Secure randomness comes ONLY from the crypto facility; the bundle contains no
other entropy source, no fetch, no timers, no filesystem beyond the injected
SQLite binding, and assumes NO browser or Node globals (the realm provides
only ECMAScript intrinsics plus what install/initialize inject).

Encoding boundary: SQL text, parameters and digest inputs are ECMAScript
strings inside the bundle; `Uint8Array` values cross the execute seam as
typed arrays where the platform supports it. Hosts bridging into SQLite must
preserve UTF-8 byte-for-byte (the `utf8` probe is the conformance check).

## 3. Calls, settlements, lifecycle

**Lifecycle Promise handling (stated once, consistently):**
`initialize`, `suspend`, `resume`, `drain` and `close` return Promises to the
NATIVE caller directly — their outcomes do NOT travel the settlement sink.
ONLY entry invocations (`invoke`) produce settlements through
`host.settle`. Native serializes BOTH calls and lifecycle on one queue (the
reference host does exactly this); a queued invoke submitted before a close
therefore always executes before it.

```ts
engine.initialize(payload): Promise<void>   // once-only, serialized
engine.invoke(entry: string, payload: unknown, callId: string): void  // void; answer via settle
engine.cancel(callId: string): 'cancelled' | 'already_settled' | 'outcome_unknown' | 'unknown'
engine.drain(): Promise<void>               // barrier snapshot; awaits REAL task chains
engine.suspend(): Promise<void>             // gates admission SYNCHRONOUSLY, then drains
engine.resume(): Promise<void>              // serialized behind the drain; revalidates
engine.close(): Promise<void>               // gates admission NOW; concurrent callers JOIN one attempt
engine.state(): 'constructed' | 'ready' | 'suspended' | 'closing' | 'closed' | 'close_failed'
engine.sinkFailures(): readonly string[]    // callIds whose settlement the sink refused
```

`closing` = a close attempt is in flight (already closed to admission,
release outcome pending); `close_failed` asserts an actual FAILED release
(nothing new admitted, explicit `close()` retries); `closed` = released.

- **callId** is native-minted, opaque: `^[A-Za-z0-9._:-]{1,128}$`. Never an
  entity id. Pending correlation is ephemeral in-memory state bounded by 64
  concurrent calls (`trusted_call_overflow` beyond); it is not a run ledger.
  A callId already pending is a typed HOST-MISUSE error thrown
  SYNCHRONOUSLY by `invoke` (checked BEFORE the admission errors, so a
  duplicate cannot cross-settle under cover of suspension or closing) —
  `invoke` never delivers a settlement for a reused pending callId, and the
  original call keeps its waiter, its handler run and its completion.
- **Settlement envelope** (the only invoke-derived value crossing the seam):

```ts
{ kind: 'completion', callId, ok: true, result }       // result: bounded plain JSON
{ kind: 'completion', callId, ok: false, failure: { code, detail } }  // detail 1..256
```

The host MUST validate every envelope with the shared validator before
trusting it: closed failure-code vocabulary, bounded plain-JSON results, and
bounded details (1..256 chars). The plain-JSON rule is REALM-AGNOSTIC (plain
objects AND ordinary arrays — of any realm — validate; an array's prototype
is its realm's `Array.prototype`, whose own prototype is that realm's
`Object.prototype`, not `null`; null-prototype objects validate too) and
rejects functions, BigInt, NaN/Infinity, `undefined`, symbols, cycles,
Date/class/foreign-prototype instances (including subclass-of-Array),
sparse arrays, non-index array properties and ACCESSOR properties — a getter
is refused WITHOUT being executed (the WHOLE envelope is checked before any
of `kind`/`callId`/`ok` is read), so validation never runs untrusted code; a
value that throws under hostile reflection is refused with a fixed reason.
Bounds apply to the WHOLE envelope: structural depth ≤ 16, ≤ 4096 nodes
(leaves charged like containers, so enormous primitive arrays cannot outrun
the budget), and serialized size ≤ 256 KiB measured in ACTUAL UTF-8 BYTES of
the JSON serialization (a UTF-16 code-unit count would under-count multibyte
text), computed only after the structural pass has ruled out accessors and
inherited `toJSON`. The engine validates every envelope with the same helper
BEFORE it crosses the sink; an entry result outside the vocabulary settles a
bounded fixed `trusted_entry_failed` instead of vanishing. The reference host
TERMINATES the known waiter of a malformed settlement with an
outcome-unknown refusal (never a silent drop); the engine never duplicates a
settlement and never claims delivery — if the sink THROWS, the call is
recorded `outcome_unknown` and surfaced in `sinkFailures()`.
- **Failure codes** (closed set): `trusted_abi_incompatible`,
  `trusted_payload_invalid`, `trusted_not_initialized`,
  `trusted_entry_unknown`, `trusted_admission_suspended`,
  `trusted_call_overflow`, `trusted_cancelled`, `trusted_entry_failed`,
  `trusted_facility_invalid`, `trusted_already_closed`. Non-typed entry
  errors degrade to `trusted_entry_failed` with a fixed detail — raw error
  text, paths and tokens never cross. Failure details are constants, never
  entry names or native error text.
- **Cancellation is LOCAL DELIVERY SUPPRESSION** — not undo, not a task
  engine. Cancelling an unsettled call marks it; its late result is
  superseded by `trusted_cancelled`; committed database work stands and is
  never claimed undone; the in-flight task stays tracked until it drains.
  Cancelling a settled call records `already_settled`. History is bounded
  FIFO; unknown ids answer `unknown` honestly.
- **Deadlines are a NATIVE obligation** (the core has no timers): native
  applies per-call deadlines and may `abandon` a waiter (the reference host
  resolves it with a host-refusal envelope and records the abandonment —
  never a fabricated entry result). A deadline exists only against an
  injected clock: adopting through the reference host REQUIRES a timer (the
  Node test harness supplies real timers OUTSIDE the bare VM; native
  supplies its native timer), and `deadlineMs` must be a positive safe
  integer. A call whose deadline elapses while still QUEUED is skipped
  before it executes — never abandoned and then run anyway. The reference
  host bounds concurrent waiters — queued calls included — at the same 64
  (`trusted_call_overflow` beyond, refused before queueing), and a call
  still waiting when close completes resolves truthfully as outcome-unknown
  (the engine settled nothing for it). On forced teardown WITHOUT drain, the
  outcome of in-flight calls is unknown.
- **Ordering guarantees**: `invoke` checks duplicate (synchronous throw) →
  closed → suspended → not-initialized → unknown-entry → overflow. Admission
  gates are SYNCHRONOUS at request time: `suspend()` and `close()` mark
  admission suspended/closed before any async work is queued, so an invoke
  issued immediately after either call is refused — there is no transient
  ready window while a close is pending. Lifecycle async work (initialize
  hook, suspend drain, resume revalidation, resource release) is serialized
  on one chain behind those gates. `resume` is serialized behind the
  suspend drain, so admission cannot reopen mid-drain, and reopens only
  after revalidation succeeds (a failed resume leaves the engine suspended,
  recoverable). Concurrent `close` callers JOIN the same attempt (including
  its failure); while the attempt runs the state is `closing` (already
  closed to admission), and a FAILED release keeps admission closed (state
  `close_failed` — nothing new is admitted, no restore-to-ready) with a
  LATER explicit `close()` retrying the release.
- **drain** is a documented BARRIER over everything admitted or refused
  BEFORE the drain call (a snapshot of the real task chains plus tracked
  refusal deliveries — deliberately not serialized on the lifecycle chain:
  it observes, it never advances). Each call stays correlated until its
  settlement has actually been DELIVERED through the sink, so completion
  means delivered or recorded as a sink failure, never merely computed.

## 4. Entries (1.0)

| name | payload | result |
| --- | --- | --- |
| `account.bootstrap` | `null`, `undefined`, or `{ userAgent?: string }` — anything else refuses `trusted_payload_invalid` | `{ accountId, displayName, email, ownerUser }` |
| `account.current` | `null` | `{ accountId, displayName, email, ownerUser }` or `null` |

`account.bootstrap` is **once per engine instance**: the first call creates
the one default account and its session; CONCURRENT calls join that single
in-flight attempt (both observe the same view — a second login path racing
the singleton cannot mint a second session); later calls only REVALIDATE that
session. After the session is revoked or expired, a retry within the same
engine fails typed (`trusted_entry_failed`) — it never silently
re-authenticates; the default account identity itself is kept. A fresh
engine over the same database file bootstraps (or re-logins) the SAME
account — the owner's singleton, not a second account.

`accountId` comes from the authoritative principal
(`principal.authentication.accountId`), not from any UI-supplied value. The
session token (`acs_…`), keys, hashing material and the SQLite path NEVER
cross the ABI — they live only in the bundle's closure. A missing or revoked
identity reads as `null` (no current account); an authority ERROR fails
typed/redacted; there is no fallback identity and no replacement.

**Owner-user view (phase 5a, 2026-10-23).** Since the shared-UI chat slice
the account result additionally carries `ownerUser`: the account's OWNER USER
row read through the identity authority itself
(`SqliteAccountIdentityStore.ownerUser` → `identity_accounts.owner_user_id`
→ `identity_users`), i.e. `{ userId, tenantId, email, displayName, status,
roles }` exactly as the bootstrap's own role projection persisted it (for the
local default: `active` and `['tenant_admin']`). This is how the shared UI's
`/me` view is derived from the REAL identity record with no fabricated user,
role or grant: a dangling owner binding reads as `ownerUser: null` (honest
absence the UI renders as typed unavailability), and a corrupt roles
projection reads as an empty `roles` array, never an invented role. ABI 1.0
is unchanged — the extension is additive on the result object, and old
consumers reading only `accountId`/`displayName` keep working.

There is intentionally NO SQL, path, secret or arbitrary-method entry: the UI
cannot reach facilities directly; it can only name these entries.

## 5. What the engine does NOT do

No `eval` of UI inputs, no dynamic method lookup, no second identity store or
schema, no networking (`fetch` is absent from the closure), no timers, no
Node/DOM globals. The native bridge vocabulary from phase 1 (native bridge
1.0) was intentionally NOT extended for this: account reads stay inside the
trusted engine; a native account capability is a later decision.

## 6. iOS adaptation (provisional — names NOT frozen)

The iOS container is expected to adapt to this ABI: evaluate the same closed
bundle in a JavaScriptCore context, provide `settle` through the native queue,
and inject facilities backed by the platform (SQLite handle exclusive to the
engine, SecRandom/System hashing, wall clock). The provisional `__KEECO_TRUSTED_ABI__`
/ `keeco.entries` names circulating in earlier iOS notes are superseded by
this document on the bundle side; the current iOS plan (which installs
SQLite/Keychain on `keecoNative` after evaluation) must converge on
`keecoTrusted.install`. Apps under `apps/mobile/ios` are untouched by this
phase; alignment happens in an authorized later phase.

## 7. Verification

- `npm run build:trusted -w @keeco/mobile` — bundle + graph proof (no
  source-shape claims; the global's shape is runtime-proven below).
- `npm run build:ui -w @keeco/mobile` — shared UI into `dist-ui` (webDir).
- `npm run build:test` then `npx vitest run tests/trusted-engine-vm.test.ts` —
  executes the closed bundle in a bare VM (no Node/DOM globals, TextEncoder
  neutralized) over the synchronous Node SQLite TEST binding on
  mkdtemp-scoped temporary databases, PLUS direct core lifecycle-race tests
  with per-attempt controllable hooks (close-during-initialize, concurrent
  and failed close with explicit retry, duplicate callIds including after
  suspend, sync-throwing handlers, throwing sinks, immediate admission
  gates, suspend-drain-resume ordering), shared-validator unit tests
  (cross-realm objects and arrays, root getters, the UTF-8 byte bound,
  hostile reflection, oversize) and reference-host deadline/bound tests on
  MANUAL timers (queued-deadline skip, malformed-settlement waiter
  termination, the 64-waiter bound counting queued calls with queued-expired
  slots held until processed, truthful close teardown), plus REAL-driver
  release-honesty coverage: a failed native close stays retryable through the
  actual bundle (`close_failed`, work refused, retry releases), and an open
  failure with a failed native cleanup is redacted with the binding stated
  retained for the host to retry. No sleeps; every wait is a drain or an
  awaited completion.

This is pre-native verification of shared source and the pinned ABI. It is
explicitly NOT device evidence; native conformance (QuickJS or equivalent)
is the next authorized phase's gate.

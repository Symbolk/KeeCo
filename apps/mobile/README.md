# @keeco/mobile

Cross-platform design (2026-10-22): [统一平台分层与宿主适配设计](../../docs/plans/2026-10-22-unified-platform-host-design.md) defines shared contracts, business logic and UI, Android/iOS native host responsibilities, plugin boundaries, and validation gates. It is a design proposal, not evidence of a working native app; the implementation status below remains applicable.

Mobile entry host (A05, design E/07). Three implementation tiers are defined.
What exists in this workspace is the **tier/entry adaptation module**, not a
finished mobile application: there is no mobile host shell, no store package,
no signing, and no real-device evidence yet.

| Tier | Content                                                                                                     | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0   | Online companion entry: secure-context Web/PWA/WebView, cached reads only, writes refused offline           | entry adaptation + **shell surface source** written (manifest, cached-read/stale, offline-write refusal); **no shell/UI packaging, no real-device verification**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| M1   | Local persistent data: local default, SQLite, drafts, authorization cache, pending queue, OS secure storage | portable SQLite **driver bridge source** written over A02's frozen `SqliteDriverPort`, with **offline write queue**, **local drafts**, the **authorization-cache adapter** (A02's `SqliteDeviceAuthorizationStore` over that driver + a required native crypto bridge), the **local-default identity seam** (A02's `SqliteAccountIdentityStore.localDefault` over that driver), the **OS secure-storage seam** (device-credential slot over a host keystore binding), and a **host composition** that opens them as one unit (`local-host.ts`) written on top; the platform keystore implementation is still external; **no device implementation yet** |
| M2   | Supported independent execution: M1 host plus a device-local Run/call ledger adaptation                     | device-local ledger **adaptation source written** (`run-ledger.ts`) and the **executor lane over it** (`execution.ts`: one `AgentRunService`, a foreground single-flight recover→dispatch pass, restart adoption from the same file); **not usable yet** — needs a Node-compatible device runtime and a native SQLite binding, plus the host's model target, then real-hardware evidence                                                                                                                                                                                                                                                                |     |

**Run status (2026-10-18).** All nine mobile suites ran **green** in the
isolated gate on snapshot T1259: item `E-MDRV` (9 files / 80 tests,
13:09:22), plus `H28` (3 files / 53 tests) and `H13` (2 files / 30 tests).
They ran on the **Node test binding**, never on a device, so "green" means
the logic is exercised, not that a phone works. The suites were re-laid out
from `src/` to `host/` afterwards, so T′ must re-run them. "Not yet run"
phrases below predate that run; read them as "not yet device-verified".

M0 talks to a KeeCo backend over HTTPS; plain HTTP is refused at entry. It
holds no local backend, no Cordis runtime, no OS keychain, no filesystem and
no background service. Cached reads may be shown offline, always marked
stale; new writes offline are refused instead of queued.

M1/M2 are not simulated. `resolveMobileTier(environment, tier)` returns the
tier only when the host reports every capability in
`MOBILE_TIER_REQUIREMENTS` — `verified_mobile_runtime`, native SQLite,
private files, OS secure storage and a pending queue, plus `local_execution`
for M2. Native claims are trusted only from a `native` shell, and no build in
this workspace reports them, so both tiers return `mobile_tier_requirements_unmet`
with the missing capability list. `mobileTierBlocker` names the real external
blocker (toolchain, signing/provisioning, real-device verification).

`src/entry.ts` is browser-safe (no `node:*`, Electron or DOM globals), so it
compiles in tests and can be bundled by whichever shell is provisioned later.

Two directories, two runtimes:

- `src/` — the browser container's bundle closure. Everything here must stay
  browser-safe (`entry.ts`, `pwa-shell.ts`, `pending-queue.ts`,
  `pending-transport.ts`, `private-files.ts`, `drafts.ts`, `secure-storage.ts`,
  `native-bridge.ts`, `index.ts`); the boundary guard enforces it.
- `host/` — Node-side adapters (SQLite bridge, local host composition, run
  ledger, executor, app assembly, the trusted half of the native bridge). They
  import `@keeco/storage/driver`, `@keeco/identity`, `@keeco/agent-runtime`
  and `@keeco/plugin-platform`, so nothing in `src/` may import from `host/`.

## M0 companion shell surface (source only, unverified)

`src/pwa-shell.ts` is what an entered M0 host runs; `src/index.ts` is the
browser-safe barrel (entry + shell, deliberately without the M1 SQLite stack):

- `createMobileManifest` — a typed web-app manifest (`standalone`, same-origin
  `start_url`/`scope` only; traversal and cross-origin paths are refused).
  Icons are not invented here; a host that ships icons adds them to the
  served document.
- `createMobileReadSurface(host)` — reads through injected ports (`request`,
  `cache`, `now`), so it runs in a PWA, a WebView bridge or a plain Node test:
  a network payload is validated before it is rendered or cached; an invalid
  payload is refused (`mobile_read_invalid_payload`) and never replaces the
  last good cache entry; offline reads come from the cache and are **always**
  marked stale; an offline cache miss is a typed refusal, never an empty
  list; a failed request falls back to the cache, also marked stale.
- `write()` — delegates to `entry.decideMobileWrite`: M0 refuses offline
  writes instead of queueing them, so a cached read can never become a write
  queue.

The `cache` port is host-owned. `src/private-files.ts` now provides a durable
implementation over an app-private directory (see below), so "cached reads"
survive a relaunch instead of living only in memory. A cache-write failure
does **not** turn a fetched, validated read into a failed one — the fresh value
is still returned, and the missing cache surfaces on the next offline read as
`mobile_read_offline_uncached`.

A service worker, if a shell provisions one, caches only shell assets; API
reads go through this surface so cached data is parsed once and never shown
unvalidated. Evidence source: `tests/mobile-pwa-shell.test.ts` — **not yet
run** (development rules forbid running tests before the write freeze).

## M1 portable SQLite driver bridge (source only, unverified)

`@keeco/storage/driver` freezes `SqliteDriverPort` (six methods + `path`) and
a 13-check conformance suite, with the desktop Node transport (worker thread +
`node:sqlite`) as the authority. `host/sqlite-driver.ts` implements that port
over a host's native synchronous SQLite binding so the same identity / session
/ delegation adapters run unchanged on a phone:

- `host/sqlite-binding.ts` — the binding contract a native shell adapter (or a
  Node test adapter) implements: one prepared statement per call, `columns()`
  decides read vs write, scripts take no parameters, idempotent `close`, and
  the host's `exclusive` claim (app-private container yes; a shared file no).
- `host/sqlite-sha256.ts` — portable SHA-256 over UTF-8, used only for the
  migration statement checksum. It produces the same digest as the desktop
  transport's `createHash('sha256')`, so `keeco_domain_migrations` rows mean
  the same thing on every host. It is bookkeeping, not a security primitive.
- `host/sqlite-driver.ts` — the six methods with the desktop transport's
  semantics: one command queue; `transaction` as one `BEGIN IMMEDIATE` batch
  with rollback on any failure; `expectRows` compared against read rows and
  write changes; integer reads above ±(2^53 − 1) refused rather than rounded
  (R22 — the binding must throw `sqlite_integer_out_of_range`); migrate
  checksum/version bookkeeping with checksum-mismatch, gap and
  newer-than-runtime refusals; per-key `coordinate` mutex; `close` draining
  `beforeClose` barriers and rejecting `sqlite_dependents_not_drained` while
  leaving the driver usable.

Stated rather than simulated: execution is synchronous inside the host
binding (a host that cannot block its UI thread must run the bridge on a
dedicated thread); there is no worker-side pre-migration snapshot — the
`beforeMigrate` hook is the host's own backup point; cross-process exclusion
is the host `exclusive` claim, the bridge enforces in-process single ownership.

Evidence status: the conformance checks, digest parity, R22 refusal, and hook
ordering exist as `tests/mobile-sqlite-driver.test.ts` (a Node test adapter
implements the binding), **ran green in the T1259 gate (E-MDRV; see the run-status note above)**.
A real device still
needs a native binding implementation and the OS secure-storage / pending-queue
pieces before M1 is a working local-default loop.

## M1 offline write queue (source only, unverified)

M0 refuses offline writes; M1 keeps them in a durable local queue. The queue
owns order, identity, bounds and refusal classes only — HTTP, sync watermarks
and conflict resolution stay with their owners (A03 sync, A02 authorization).

- `src/pending-queue.ts` — the engine, over injected store/writer/clock/online
  ports, so it is browser-safe and runs in a plain Node test. Strict FIFO by
  `(createdAt, id)`; an entry that cannot be sent halts the drain instead of
  being sent around; `enqueue` never sends (the host drains explicitly, so
  ordering stays deterministic).
- **Idempotency**: every entry carries a stable server-facing `key`; an entry
  is removed only after the sender confirms, so a crash between commit and
  removal replays the same key. Server-side dedupe is the authority; the queue
  never claims delivery on its own.
- **Transient vs terminal**: a network/5xx failure (or any unclassified throw)
  halts the drain and keeps the entry with an incremented `attempts`; an
  explicit terminal refusal (authorization, validation, conflict) moves it to
  `quarantined` and stops the drain. A quarantined write is never sent again
  and never dropped — the host resolves it with `resolve(id, 'retry' |
'discard')`, and the UI label says `未同步 · 需要处理`, never "synced".
- **Bounds**: `maxEntries` (500) and `maxBytes` (4 MiB) refuse new writes with
  `mobile_queue_full` rather than evicting old ones. Quarantined entries count
  toward the bound, so a stuck write surfaces as pressure instead of hiding.
- `host/pending-queue-sqlite.ts` — the durable store on the same driver port
  (`mobile_pending_writes` domain, own migration): order, attempts and
  quarantine state are read back exactly as written across a restart; `update`
  is guarded by the row's presence so a row another drain removed is never
  recreated.

Evidence source: `tests/mobile-pending-queue.test.ts` (engine rules, plus a
real `node:sqlite` restart drill), **ran green in the T1259 gate (E-MDRV; see the run-status note above)**.

## M1 local drafts (source only, unverified)

A draft is text the user has written but not submitted. It is neither a cached
read nor a queued write, so it gets its own engine and store rather than
borrowing the queue:

- `src/drafts.ts` — browser-safe engine over an injected store and clock.
  Drafts are versioned per target; `save` takes an explicit guard — omit
  `expectedVersion` to overwrite unconditionally, pass a number for
  compare-and-swap, pass `null` to require that no draft exists yet. A stale
  version is a `mobile_draft_conflict` carrying the current version, never a
  silent overwrite of text the user cannot see. Empty bodies, bodies over the
  byte bound, and new targets at the count bound are refused with typed
  reasons; replacing an existing target is still allowed at the cap.
- `host/drafts-sqlite.ts` — durable store on the same frozen driver port
  (`mobile_drafts` domain, own migration). Each guard arm is enforced by the
  statement itself (`INSERT` under `expectRows: 1`, `UPDATE … WHERE target=?
AND version=?`, `INSERT … ON CONFLICT DO UPDATE`), so a second writer or a
  crashed-then-restarted app cannot both win a save.
- `mobileDraftLabel` renders `草稿（未提交）`; nothing in this module can label
  a draft as sent — submission is the pending queue's job.

Retention (`retentionMs`, default 30 days) is enforced by `prune`, which the
host calls; nothing prunes in the background without a host.

Evidence source: `tests/mobile-drafts.test.ts` (engine rules, plus a real
`node:sqlite` restart drill and a direct stale-version write), **ran green in the T1259 gate (E-MDRV; see the run-status note above)**.

## M1 authorization cache adaptation (source only, unverified)

The offline authorization decisions are A02's: `SqliteDeviceAuthorizationStore`
seeds an entry only from an eligible credential, replays it under the hard
deadline (floored trust clock) and invalidates it through credential rotation,
revocation or account merge. `host/authorization-cache.ts` is the host seam over
that frozen store:

- `openMobileAuthorizationCache(driver, { crypto })` applies identity's schema
  on the same `SqliteDriverPort` the queue/drafts use and returns the store
  plus its minimal `DeviceAuthorizationPort` (the same object — no second
  authority).
- The native `IdentityCryptoPort` bridge (`sha256Hex`, `randomUrlSafeToken`) is
  **required**: there is deliberately no Node default on a device host, and the
  module checks the shape before opening. A cache that cannot hash device keys
  must not open and silently miss.
- A miss is typed (`unknown_credential` / `no_entry` / `entry_expired`), never
  an allow; this module contains no policy, no deadline math and no scope
  judgement to drift from identity's.

Not re-exported from the browser-safe barrel: `@keeco/identity` imports `pg`
and Cordis at package level, so this module needs a Node-compatible device
runtime (the same precondition as the M2 ledger). An M0 PWA must not load it.

Evidence source: `tests/mobile-authorization-cache.test.ts` (schema on the
mobile driver, missing/malformed bridge refusal, typed miss, miss survives a
restart), **ran green in the T1259 gate (E-MDRV; see the run-status note above)**.

What is still missing for a working M1 is the platform keystore implementation
behind the secure-storage binding and a native shell that supplies the crypto,
SQLite and keystore bridges — external to this workspace.

## M1 OS secure-storage seam (source only, unverified)

M1 keeps the device credential across restarts: its hash lives in the SQLite
authorization cache, the credential itself must sit in the platform keystore.
`src/secure-storage.ts` is that seam:

- `SecureStorageBinding` — the native contract a device shell implements
  (`get`/`set`/`delete`, synchronous like the SQLite binding). The host supplies
  protection at rest; this module never encrypts, hashes or copies the value
  anywhere else. There is **no in-memory or file fallback**: a host that could
  not resolve `os_secure_storage` must not construct this at all.
- `openMobileSecureStorage(binding)` validates the binding shape before use, so
  a half-implemented keystore fails at open rather than mid-pairing.
- The slot is single (`keeco.device-credential`): `loadDeviceCredential()`
  returns the credential or `null` for a miss (a miss is not a failure),
  `saveDeviceCredential()` replaces it atomically from the caller's view, and
  `clearDeviceCredential()` empties it. Rotation is the pairing flow's job.
- Values are bounded by **bytes** (8 KiB) not code units, so a multibyte token
  cannot slip past the bound; empty values are refused without touching the
  stored one.
- Platform failures become typed `MobileSecureStorageError` codes
  (`unwritable`/`unreadable`/`unremovable`) and never echo the stored value.

Evidence source: `tests/mobile-secure-storage.test.ts` (shape refusal, restart
round-trip, empty/oversize refusal, classified failures without value echo),
**ran green in the T1259 gate (E-MDRV; see the run-status note above)**.

Not re-exported from the browser-safe barrel: it is part of the M1 stack, which
an M0 PWA must never load.

## M1 local-default identity seam (source only, unverified)

M1's promise is a local default **without a cloud account**. That bootstrap is
A02's, not a second implementation: `SqliteAccountIdentityStore.localDefault`
writes account + unusable credential + personal tenant + owner user + admin
binding + singleton marker + audit + a live session as one transaction batch,
and the singleton constraint makes a second default structurally impossible.
`host/local-identity.ts` is the host seam over it:

- `openMobileLocalIdentity(driver, { sessionTtlMs, rememberMeTtlMs, crypto, now? })`
  checks the driver shape and both TTLs (positive safe integers, remember-me
  not shorter than the live session) before opening, so a zero-length session
  cannot be created by accident. The returned store is A02's — this module
  owns no policy, no default and no credential. Since the shared-portability
  slice (2026-10-22) the seam consumes `@keeco/identity/portable` and
  **requires** the explicit native crypto capability — no Node fallback
  exists on this path.
- `localDefaultAccountId(result)` reads the id from
  `login.principal.authentication.accountId`, keeping identity's nesting out of
  the caller. The first call bootstraps; every later call — and every restart
  over the same owner file — mints a new session for that same account.
- `mobileLocalDefaultMetadata({ deviceKey?, userAgent? })` builds the use-case
  metadata honestly: a device host has no HTTP request, so `ip` is `null`
  rather than a placeholder address, and `deviceKey` appears only when given.

Not re-exported from the browser-safe barrel. The identity closure itself is
now Node/pg/Cordis-free (see `LOCAL-IDENTITY-PORTABILITY.md` and
`npm run verify:identity-closure -w @keeco/mobile`); the authorization cache
and other host seams still need a Node-compatible device runtime.

Evidence source: `tests/mobile-local-identity.test.ts` (first bootstraps the
default; the second call returns the same account with a new session; restart
over the same file answers the same account; TTL and driver-shape refusals;
honest metadata; explicit-crypto resolve; mid-batch bootstrap failure leaves
no partial default; singleton-race retry outside the coordination scope),
**ran green in the T1259 gate (E-MDRV; see the run-status note above) for the
pre-slice assertions; the portability additions are source-only until the
supervisor's unified verification**.

## M1 local host composition (source only, unverified)

`host/local-host.ts` opens the M1 stack as one unit on ONE owner driver, in a
fixed order — identity → offline authorization cache → keystore → drafts →
queue — and closes it as one. It adds no policy and no second authority: every
seam is A02's or an A05 adapter over it, returned unchanged.

- `openMobileLocalHost({ driver, identity, crypto, secureStorage, queue?, draftLimits?, now? })`.
  The host **takes ownership** of the driver: `close()` closes it (idempotent
  from the caller's view) and drains its `beforeClose` barriers.
- **Fail-closed**: if any seam refuses to open, the driver is closed before the
  original error is rethrown, so a caller never holds a half-open stack it
  cannot reconstruct.
- The native crypto bridge is required (the authorization cache cannot hash
  device keys without it).
- The queue is opened **only** when the shell supplies a sender _and_ a
  connectivity probe; otherwise `queue` is `null`. A queue that could accept
  writes but never drain would be a backlog with no way out, so it is not
  invented.

What this makes checkable: the M1 loop — local default → draft → queued write
→ close → reopen — answers the same account, the same draft and the same
server-facing idempotency key. Evidence source: `tests/mobile-local-host.test.ts`
(seams on one driver and one close, restart loop, no-sender refusal, fail-closed
open), **ran green in the T1259 gate (E-MDRV; see the run-status note above)**. It is still not a device implementation: the native
SQLite/keystore bindings and the shell remain external.

## M2 device-local execution adaptation (source only, unverified)

`host/run-ledger.ts` opens the device-local ledger; `host/execution.ts` is the
executor over that SAME ledger — the software half of "a supported local run
survives app kill and resumes from the same ledger" (R11):

- `openMobileExecution({ ports, authority, scope, targets, ... })` constructs
  agent-runtime's ONE execution authority (`AgentRunService`) over the mobile
  `SqliteRunStore`. The returned `service` is the service itself; `submit()`
  is `service.submit()` plus a wake on `created` **and** `duplicate` (a crash
  between the durable write and the wake must not leave an accepted run
  waiting for the interval).
- The pass runs `recover()` then `dispatchReady()`, single-flight, with each
  phase fault-isolated and reported through `onError`. It mirrors
  `createPersonalLocalExecutionPump` decision-for-decision but is restated
  rather than imported: `@keeco/execution-plane` is the Node integration hub,
  and pulling its barrel for one small pump would drag the full dependency
  closure into the device bundle. The pump owns no policy and no durable
  fact — the ledger stays the authority.
- **No target, no lane**: construction refuses a target list in which no
  target declares `model.generate` (`mobile_execution_requires_model_target`).
  With no model target every dispatch could only converge a FAILED attempt
  (`no_execution_target`), never a result; a host without a model
  configuration keeps the ledger-only seam instead. The model target itself
  (catalog + sealed credentials) is the host's composition, exactly as on the
  desktop; this module never invents one and never falls back to echo.
- **Foreground only**: the timer is unref'd by default, `stop()` waits out the
  in-flight pass, and the ledger stays open (the caller owns the driver and
  closes it). `backgroundResidency` and `pluginShell` stay false.

Evidence source: `tests/mobile-execution.test.ts` — refusal of a model-less
target list, submit → process death (driver closed) → reopen the same file →
the run finishes exactly once with the model request made only by the second
instance, honest capabilities, timer stop. **Ran green in the T1259 gate (E-MDRV).** Mid-flight
dead-lease takeover is A04's assertion surface
(`personal-local-recovery-execution.test.ts`, H26/R23) and is not duplicated.

## M1 queue transport: HTTP sender + connectivity probe (source only, unverified)

`src/pending-queue.ts` deliberately knows nothing about HTTP; `src/pending-transport.ts`
is the other half a real M1 host drains through:

- `createMobileHttpPendingWriter({ resolveTarget, authorization?, fetchImpl?, timeoutMs? })` —
  the queue target label is mapped by the HOST (`resolveTarget`), never parsed by
  the queue. The stored body is sent byte-for-byte with the entry's
  `idempotency-key`; `authorization` is asked before **every** send, so a rotated
  key lands on the next call and a revoked one refuses with zero wire.
- Classification: 2xx resolves; **401/408/425/429/5xx are transient** (a
  re-login or a later attempt can save the same entry); **403
  (`mobile_send_forbidden`) and other 4xx are terminal** (a revoked credential,
  validation or gone answer does not improve by repeating the bytes); a 409 is
  terminal too and carries its own `mobile_send_conflict`; **3xx is terminal** —
  following a redirect
  would send the body and its idempotency key to an origin the host never
  configured, so the sender passes `redirect: 'manual'` (a browser's opaque
  redirect with `status 0` gets the same terminal refusal); transport
  failures/timeouts are transient; an unknown or malformed
  target is terminal (`mobile_send_target_unresolved` / `mobile_send_target_invalid`),
  never an endless retry. A valid server error code (`{error:{code}}` or
  `{code}`) is kept verbatim as the quarantine reason.
- `createMobileConnectivityProbe({ url, fetchImpl?, timeoutMs? })` — starts
  **offline** and only an observed HTTP response flips it; `navigator.onLine` is
  deliberately not used (a device can be on Wi-Fi with an unreachable gateway).
  `refresh()` is single-flight; the host decides when to refresh, and the queue
  re-reads `online()` on every drain.

Evidence source: `tests/mobile-pending-transport.test.ts` (body/headers,
per-send authorization, the full classification table, redirect refusal, timeout,
bounded error-body read, probe offline→online→offline, single-flight refresh,
and a queue drain gated by the probe) — **written, not run** (development
freeze).

## M1 private files + durable read cache (source only, unverified)

`src/private-files.ts` is the adapter behind the `private_files` capability
claim. It does not open a filesystem: the host supplies a
`PrivateFilesBinding` — a **flat** app-private directory with
`read`/`write` (atomic replace)/`remove`/`list` — so a mobile shell never
grants arbitrary paths.

- `createMobilePrivateFileStore(binding, {maxFiles?, maxBytes?, maxValueBytes?})`
  — a bounded key/value store. Names are validated before every binding call
  (alphanumeric first, `[A-Za-z0-9._-]` only, ≤128 characters), so no call can
  escape the directory. Bounds **refuse** with a typed outcome
  (`mobile_private_file_too_large`, `mobile_private_file_store_full`) instead
  of evicting silently, and a replaced file frees exactly its own previous
  bytes against the total-byte bound.
- `createMobilePrivateReadCache(binding, {maxEntries?, maxBytes?,
maxValueBytes?, prefix?})` — the durable `MobileReadCachePort`. A read path
  is stored as `read-<16 hex FNV-1a 64>`; the full key sits in the JSON
  envelope and is verified on read, so a hash collision is a miss, never
  another page's data. Corrupt or foreign envelopes are removed. This layer
  **does** evict — oldest `fetchedAt` first — because a cache may forget,
  unlike the pending queue, whose whole purpose is never to lose a user's
  write. An over-size value is not cached and never throws into the read path.
- The store does not claim encryption at rest. Confidentiality comes from the
  OS app-container sandbox; the app's secrets stay in the OS keystore
  (`secure-storage.ts`), not in these files.

Evidence source: `tests/mobile-private-files.test.ts` (flat-name refusal,
per-file/file-count/byte bounds including the replaced-size accounting,
binding-shape refusal, hashed-name + envelope-key verification, corrupt and
foreign envelopes, oldest-first eviction, same-key rewrite at the bound,
over-size skip, and the M0 surface reading from the durable cache after a
simulated relaunch) — **written, not run** (development freeze).

## Host shell assembly: one cache, no silent defaults (source only, unverified)

`host/shell-host.ts` turns the platform pieces a shell actually has into the
`MobileShellHost` the M0 surface runs on, so neither the durable read cache
nor the tier claims are left to each host's discretion:

- `createMobileShellHost({environment, request, now, cache? | privateFiles?,
cacheLimits?})` — with a `privateFiles` binding it builds the durable cache
  from `src/private-files.ts`; with an explicit `cache` port it uses that port
  verbatim; with **both** it refuses (`mobile_shell_host_cache_ambiguous`),
  because silently preferring one drops the other's durability guarantee;
  with **neither** it refuses (`mobile_shell_host_cache_required`) rather than
  inventing a memory cache that would make "cached reads" true until the first
  relaunch. `cacheLimits` next to an explicit cache is refused
  (`mobile_shell_host_binding_invalid`) instead of being ignored, and every
  malformed piece (non-object environment, non-function request/clock, bad
  cache/binding) is refused before anything is built.
- The environment passes through untouched (tier admission stays
  `entry.ts`'s decision) and the returned host is frozen.

Evidence source: `tests/mobile-shell-host.test.ts` (durable cache across a
simulated relaunch through the read surface, explicit-cache identity,
both/neither refusals, bounds-vs-explicit-cache refusal, malformed bindings,
environment pass-through and freezing) — **written, not run** (development
freeze).

## Mobile app assembly: M0/M1/M2 in one owner (source only, unverified)

`host/app.ts` is the seam that composes the pieces in one honest order:

- `openMobileApp(options)` resolves the tier with `resolveMobileEntry` /
  `resolveMobileTier` and returns a **typed refusal** (`ok:false` + reason +
  missing capabilities) without opening anything when the host cannot meet the
  tier. It never upgrades a tier and never papers over a missing capability.
- M0 returns only the read surface (`createMobileReadSurface`); M1 opens
  `openMobileLocalHost` (identity → authorization cache → keystore → drafts →
  queue) over the caller's owner driver; M2 additionally opens
  `openMobileRunLedger` and `openMobileExecution` over the SAME driver, so the
  result's `execution.service` is the one `AgentRunService`.
- `close()` is idempotent and shared between concurrent callers; M2 stops the
  foreground pass first (waiting out an in-flight pass) and then closes the
  owner driver. A construction failure part-way (for example an M2 target list
  with no `model.generate`) closes the M1 stack and the driver before the error
  is rethrown — a caller never receives a half-open stack.

Evidence source: `tests/mobile-app.test.ts` (M0 read-only surface; native and
insecure refusals; refusal leaves the caller's driver usable; M1 open→close
closes the driver; M2 submits and finishes a run through the one authority;
M2 without a model target fails closed; a construction failure closes the
driver) — **written, not run** (development freeze).

## Native bridge contract (source only, unverified)

`src/native-bridge.ts` + `host/native-bridge-host.ts` are the ONE platform-neutral
seam between a real native shell (Android WebView, iOS WKWebView) and the
trusted host — the contract both platforms freeze instead of growing two
private bridges. Full integration doc with signatures and JSON examples for
the iOS owner: [`NATIVE-BRIDGE.md`](./NATIVE-BRIDGE.md).

- The UI half is a versioned envelope protocol (v1.0) over an injected carrier
  (`window.__keecoNativeBridge`: async `request`, optional `cancel` /
  `onEvent`, always invoked as methods so the carrier keeps its receiver).
  Bounded operation vocabulary (`host.describe`, `host.events`) with STRICT
  per-operation payload schemas, a symmetric 256 KiB envelope bound (requests,
  responses, events and host results; unserializable bodies are typed
  failures), `nb-` correlation keys (never entity IDs), typed failures whose
  details are fixed strings (native/carrier Error text, paths and tokens never
  cross), per-call deadlines (`timeoutMs`, default 15 s; streams use it as the
  idle window between events) with honest "asked to cancel" semantics, and
  opaque stream cursors with bounded replay dedup.
- Streams are ACCEPTANCE-FIRST: no event is delivered — and `done` never
  settles — until the request response validates. Early events are buffered
  (bounded by count AND aggregate bytes, each envelope measured before
  storage) and flushed only after acceptance; a failure or
  protocol-incompatible response discards them with zero consumer delivery,
  and a single oversized/unserializable early event or a pre-acceptance flood
  rejects promptly, typed, with the request cancelled. Every event must carry
  the acceptance's ephemeral `nbc-` channel generation (host-instance- and
  protocol-scoped, minted only by the host dispatcher BEFORE the handler runs
  and handed to it as a trusted `{ protocol, channel }` context — never an
  entity ID or credential), so stale-generation events cannot ride a matching
  key and a mismatched-protocol host can never produce a validating
  acceptance; a malformed event claiming this stream terminates it typed
  instead of hanging. Shape/key/channel checks are integrity, not
  authentication — native frame/origin/packaged-source verification stays
  mandatory on the shell.
- The trusted half (`createMobileNativeBridgeHost`) refuses oversized,
  malformed, foreign-protocol, unknown-operation and schema-violating requests
  before any handler runs; a vocabulary operation with no native handler
  answers `mobile_bridge_operation_unavailable` instead of being faked, and a
  throwing handler degrades to a fixed-detail `mobile_bridge_operation_failed`.
  `mobileEnvironmentFromNativeDescription` maps a validated handshake into the
  `MobileEnvironment` tier admission consumes — `secure_context` cannot be
  claimed over the bridge and `localBackend` stays false.
- No carrier exists in any current build, so `bridge.available === false`
  everywhere and every native capability stays unclaimed (M1/M2 stay refused
  with their real missing list). The synchronous device bindings stay in the
  trusted core's execution domain (design §11.1); they are not wedged into the
  envelope protocol. The iOS next phase (independent trusted portable bundle,
  serial host queue, explicit suspend/drain/resume lifecycle, a bundle ABI
  enumerating JSC's missing facilities, untangling the identity dependency
  closure) is recorded in `NATIVE-BRIDGE.md` and not implemented.

Evidence source: `tests/mobile-native-bridge.test.ts` (absent carrier, loopback
handshake and negotiation, incompatible protocol, malformed/oversized/
unserializable responses, unknown operations, strict payload schemas,
cancellation before/mid-flight/sync-during-dispatch with and without a cancel
channel, throwing cancel/unsubscribe/consumer callbacks, deadlines and invalid
`timeoutMs`, acceptance-first streaming incl. buffered sync done,
event-then-incompatible, event-then-failure, missing channel, buffer overflow,
stale-generation drops, malformed-event termination, bounded replay dedup,
host assembly refusals incl. handler-forged channels, environment mapping and
honest tier admission) — **written, not run** (development freeze).

## Trusted engine ABI + closed identity bundle (phase 3, source only, unverified)

The portable identity now has a native execution seam: a CLOSED bundle a
native trusted engine evaluates, with a versioned ABI. Full contract:
[`TRUSTED-ABI.md`](./TRUSTED-ABI.md) — this is the summary. The ABI is a
**candidate** until the supervisor's unified verification passes.

- `src/trusted-abi.ts` — the one definition site of the seam vocabulary:
  ABI 1.0 (strictly parsed), the settlement envelope (bounded plain-JSON
  results, closed failure vocabulary), the call-id shape and the facility
  validators. Pure; both native adaptations and tests validate with exactly
  these helpers.
- `host/trusted-engine-core.ts` — the generic mechanics: once-only
  initialization (once-only even after a refused initialize), SYNCHRONOUS
  admission gates with serialized async lifecycle work (suspend/close refuse
  invokes immediately at request time; close during initialize never leaves
  a ready engine; concurrent close callers JOIN one attempt; a FAILED close
  stays closed to admission in the retryable `close_failed` state — no
  restore-to-ready), bounded (64) ephemeral pending correlation where a
  duplicate pending callId is a typed host-misuse error thrown
  SYNCHRONOUSLY (never a settlement — the original keeps its waiter),
  admission order duplicate → closed → suspended → not-initialized →
  unknown-entry → overflow, ASYNC-only settlements (never a serialized
  Promise) with drain a documented barrier awaiting the REAL task chain
  through delivery, bounded local cancellation facts
  (committed work is never claimed undone; deadlines are a native
  obligation — the core has no timers), throwing-sink failures recorded as
  `outcome_unknown`, never claimed delivered. No business logic.
- `host/trusted-entries.ts` — the bundle entry (NO module exports: its single
  top-level side effect assigns `globalThis.keecoTrusted` to the bundle
  object, so the evaluated IIFE global IS that object — no namespace
  wrapper, no host-side unwrapping): installs the shared UTF-8 encoder
  FIRST (`host/shared-utf8.ts`, WHATWG-conforming incl. lone surrogates and
  input conversion — bare JSC has no TextEncoder), then on initialize
  installs the facility CSPRNG as the realm's `crypto.getRandomValues` (so
  `uuid` mints ids with NATIVE random only), passes the native clock into
  the identity authority, and builds the REAL authority over the injected
  facilities (`MobileSqliteDriver` + `openMobileLocalIdentity`, no second
  store) with fail-closed resource takeover (a failed RELEASE keeps the
  handle for the close retry). Two entries:
  `account.bootstrap` (ONCE per engine instance; concurrent calls join the
  one in-flight attempt; later calls only revalidate — a revoked/expired
  session never silently re-authenticates on retry) and `account.current`
  (revalidated via `identity.resolve`; missing/revoked reads as `null`).
  Garbage payloads refuse typed. The
  session token lives only in the bundle closure — it never crosses the
  ABI. No SQL/path/secret/arbitrary-method entry exists; the phase-1
  bridge vocabulary was intentionally NOT extended.
- `host/trusted-engine-host.ts` — the executable reference host
  (`adoptTrustedBundle`): strict ABI check + whole-engine-surface check
  before install, settlement validation gate, ONE serial queue for calls
  AND lifecycle (a queued invoke can never run after close), bounded
  settlement history, host-owned per-call deadlines (native obligation
  restated: elapsed waiters get a host refusal, never a fabricated result),
  `abandon()` for explicit outcome-unknown resolution.
- `scripts/build-trusted.mjs` → `npm run build:trusted` — produces
  `dist-trusted/trusted-identity.js` (IIFE; the global is assigned by the
  entry itself and proven at runtime by the bare-VM test below — the build
  makes no source-shape claims) AND verifies the graph in the same step (no
  Node builtins — rejected before resolution — no `pg`, no Cordis, pinned
  `uuid` resolving its browser condition for the native-CSPRNG random
  path). `dist-trusted` is not a webDir and is never
  copied into the UI.
- Evidence: `tests/trusted-engine-vm.test.ts` evaluates the CLOSED bundle in
  a bare VM context (no Node/DOM globals; TextEncoder neutralized) and
  drives it through the reference host with the Node SQLite TEST
  binding on mkdtemp-scoped temp DBs removed in `finally` (the runtime
  global-shape proof; bootstrap/reopen
  stable accountId; concurrent bootstrap joining one attempt; sanitized
  view/no credential leak, entry-boundary
  facility failure redaction, invalid facilities, strict ABI refusals
  including `'01.0'`, UTF-8 boundary, cancellation facts with committed
  work standing,
  clock-driven expiry with no silent re-login, suspend/resume/close with
  immediate admission gates), PLUS
  direct core lifecycle-race tests with per-attempt controllable hooks
  (close during initialize, concurrent/failed close with explicit retry,
  duplicate callIds incl. after suspend, sync-throwing handlers, throwing
  sinks, suspend-drain-resume ordering) and shared-validator unit tests
  (cross-realm plain objects ACCEPTED, accessors rejected unexecuted,
  oversize/depth/node bounds, closed failure vocabulary) — no sleeps,
  every wait is a drain or an awaited completion. **Written, not run**
  (development freeze). Pre-native verification only; not device evidence.

## Local shared-UI packaging (phase 3, source only, unverified)

- `npm run build:ui` (`scripts/build-ui.mjs`) bundles the EXISTING client
  app (`src/client/app/main.tsx` through the existing shared pages) with the
  EXISTING client Vite config — loaded as the config file so its aliases and
  defines apply unchanged — overriding only what a local container needs:
  output to `apps/mobile/dist-ui` (the Capacitor webDir), relative asset
  base, and the three remote CDN webfont `<link>`s stripped (the build FAILS
  if the output HTML still references a remote stylesheet — local boot never
  depends on a remote font). The default web/desktop build is untouched.
- `capacitor.config.json` — Capacitor 8.5.3: appId `ac.cn.tlaic.keeco`,
  appName KeeCo, webDir `dist-ui`, `androidScheme https`, mixed content and
  cleartext refused, NO production `server.url`.
- **Config alone is not a security boundary.** Per the Android container
  review, Capacitor's default WebView bridge carries legacy fallbacks,
  generic plugin dispatch and reserved file routes; the native shell must
  fail-closed around the trusted engine (evaluate only `dist-trusted`, never
  dev-server URLs), which is exactly what the trusted ABI above assumes.
  The Android scaffold is generated by the supervisor after handover; no
  native/Gradle source is written in this phase and `apps/mobile/ios` is
  untouched.

## What can continue without hardware or signing

These are software work items A05 can still implement before a device exists:

- the M0 entry contract and refusal paths (done);
- the M0 shell surface (manifest, secure-context check, cached-read/stale
  rendering, offline-write refusal) — done as `src/pwa-shell.ts`; only the
  host-side packaging (manifest document, icons, service worker, store
  listing) remains, and that needs a provisioned shell;
- the M1/M2 port seams: local SQLite driver interface (done — see above),
  offline write queue engine + durable store (done — see above), local drafts
  engine + durable store (done — see above), authorization-cache adapter over
  A02's frozen store (done — see above), local-default identity seam over
  A02's `localDefault` (done — see above), M1 host composition over one owner
  driver (done — see above), OS secure-storage seam (done — see
  above), device-local Run ledger adaptation
  against the existing neutral RunStore port (done — see above), the M2
  executor lane over that ledger (`AgentRunService` + single-flight
  recover→dispatch pass, restart adoption; done — see above), the queue's real
  HTTP sender and connectivity probe (`src/pending-transport.ts`; done — see
  above), the private-files store and durable read cache
  (`src/private-files.ts`; done — see above), the host shell assembly that
  wires that cache into the surface with one-source-no-fallback refusals
  (`host/shell-host.ts`; done — see above), the M0/M1/M2 app assembly
  that composes tier resolution, the read surface, the local host and the
  executor (`host/app.ts`; done — see above), and the platform-neutral native
  bridge contract with its trusted host seam and client adapter
  (`src/native-bridge.ts` + `host/native-bridge-host.ts`; done — see above);
- the mobile acceptance matrix entries expressed as `blocked`/`manual` with
  the exact missing precondition.

The following genuinely require external resources: a verified mobile runtime
and toolchain, signing identities and store provisioning, real iOS/Android
hardware for lifecycle/lock/background tests, and the platform keystore
implementations. Missing signing does **not** block the software work above.

## Real-device acceptance checklist (not executed)

No mobile hardware, signing identity or store provisioning exists in this
workspace, so none of these can be claimed. They are written down so the
manual matrix is concrete once a host is provisioned:

- M0: secure-context refusal over plain HTTP; offline cached reads marked
  stale; offline write refused (no queue); session expiry and re-login.
- M1: first launch creates a local default without a cloud account; SQLite
  survives process kill and OS update; drafts and pending writes replay on
  reconnect under authorization/conflict rules; OS secure storage read-back;
  private-file permissions; backup/restore of the app data directory.
- M2: a supported local run survives app kill and resumes from the same
  ledger; no claim of background residency, Shell, all plugins or offline
  models; battery/thermal limits recorded per platform.
- Lifecycle: background/foreground transitions, permission prompts, install
  and upgrade, uninstall data removal.

## Status

Source only, **unverified**. No tests/builds/services are run during
development; the `@keeco/storage` dependency and tsconfig references added for
the M1 bridge are pending A01's atomic install/lockfile batch, and build
registration stays A01-owned. Nothing here is a complete mobile app loop, and
no store listing, signing certificate or device provisioning is claimed.

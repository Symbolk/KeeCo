# KeeCo Android native host (phase 4)

This slice implements the real Android native host for the closed trusted
identity bundle (commit 73d7a349's `dist-trusted/trusted-identity.js`, ABI
1.0) inside the canonical generated Capacitor 8.5.3 project
`apps/mobile/android`. It adds native facilities and a hardened WebView
boundary; it does **not** wire chat/auth/session/Run/model — see "Honest
gaps" below.

## Source map

| File                                                                 | Role                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `android/app/src/main/java/ac/cn/tlaic/keeco/trusted/TrustedWire.kt` | bounded JSON wire (depth 16 / nodes 4096 / 256 KiB, safe integers, no NaN/Infinity)                                                                                                                                                                                                                                                                                                                                                                                                    |
| `.../trusted/SqlScript.kt`                                           | quote/comment-aware SQL script tokenizer + single-statement enforcement + fail-closed statement-head preflight (AndroidX `prepare` discards tails; this restores full-script semantics)                                                                                                                                                                                                                                                                                                |
| `.../trusted/KeecoSqliteBinding.kt`                                  | native `MobileSqliteBinding`: exclusive per-path owner registry, exactly-one-statement `execute` (columnCount>0 ⇒ read, `SELECT changes()` precision, ±(2^53−1) refusal with `sqlite_integer_out_of_range`), two-phase `executeScript`, idempotent `close`                                                                                                                                                                                                                             |
| `.../trusted/KeecoCrypto.kt`                                         | SecureRandom, real SHA-256 (UTF-8, lowercase hex), 32-byte unpadded base64url tokens                                                                                                                                                                                                                                                                                                                                                                                                   |
| `.../trusted/KeecoKeystore.kt`                                       | AndroidKeyStore AES-256-GCM slots: fresh 12-byte nonce per seal, GCM tag verification, versioned atomic envelope file, distinct missing/`UNAVAILABLE`/`INVALIDATED`/`CORRUPT` failures, no dev key, no plaintext fallback                                                                                                                                                                                                                                                              |
| `.../trusted/TrustedQuickJsEngine.kt`                                | serial QuickJS owner (single-thread dispatcher, memory/stack/eval-time limits); evaluates ONLY the two packaged immutable sources plus fixed `__keecoCall('<method>')` expressions; strict ABI adopt + whole-engine-surface check + UTF-8 probes (incl. lone-surrogate → `EF BF BD`); lifecycle ops deadline-bounded (outcome-unknown + realm quarantine on expiry); strict random/blob port refusal (no `?: 0` coercion); idempotent close; honest raw-binding release after JS close |
| `.../trusted/TrustedSettlements.kt`                                  | native mirror of `validateTrustedSettlement` + strict overflow-refusing ABI version parse                                                                                                                                                                                                                                                                                                                                                                                              |
| `.../trusted/TrustedHost.kt`                                         | native mirror of `trusted-engine-host.ts`: one serialized queue for calls AND lifecycle, `host-XXXXXX` callIds, ATOMIC 64 union admission (check+insert under one lock), immediate suspended/closing gates, real deadlines with queued-skip, malformed ⇒ outcome-unknown refusal, idempotent retryable close that stops its own executors on success                                                                                                                                   |
| `.../trusted/TrustedHostHolder.kt`                                   | process-singleton host + ASYNC lifecycle coordinator (one serialized executor; the UI thread never blocks): app-start bootstrap, pause-suspend, resume+revalidate convergence, finish KEEPS the suspended host for the next launch; readiness record (NOT_READY/READY/FAILED) cleared on release; orphan host AND orphan raw-binding close-retry with typed refusal; NO test reset hook                                                                                                |
| `android/.../assets/keeco/trusted-dispatch.js`                       | fixed dispatch adapter (hand-audited, packaged): builds the facilities payload, wires `settle`, blob markers, fills the ORIGINAL `getRandomValues` array — never interpolates payload values into source                                                                                                                                                                                                                                                                               |
| `android/.../KeecoBridgePlugin.kt`                                   | hardened WebView boundary (initial plugin, runs before first page load): feature preflight, exact-origin (`https://localhost`, default port) named channel, ServiceWorker guard, main-frame user-gesture non-redirect external navigation                                                                                                                                                                                                                                              |
| `android/.../KeecoNativeBridge.kt`                                   | named-channel envelope handler: shared native-bridge failure vocabulary, cursor grammar, truthful readiness-derived capabilities (`local_execution` false)                                                                                                                                                                                                                                                                                                                             |
| `android/.../KeeCoApplication.kt`, `MainActivity.java`               | app start delegates bootstrap to the holder's async coordinator (off the UI thread, typed-error logging, truthful readiness); MainActivity preflights WEB_MESSAGE_LISTENER + DOCUMENT_START_SCRIPT fail-closed BEFORE Bridge construction, public async suspend/resume on pause/resume, finish keeps the suspended host                                                                                                                                                                |

## Build (supervisor steps)

```bash
# 0. wrapper pin — SUPERVISOR ONLY (Claude's edit to this file was denied):
#    append to apps/mobile/android/gradle/wrapper/gradle-wrapper.properties:
#    distributionSha256Sum=ed1a8d686605fd7c23bdf62c7fc7add1c5b23b2bbc3721e661934ef4a4911d7c

# 1. trusted bundle: `./gradlew assembleDebug` now runs the deterministic
#    `syncTrustedBundle` task first (build:trusted + sync:native-trusted with
#    declared inputs/outputs, so stale TS inputs cannot pass as up-to-date),
#    then `verifyTrustedBundle` independently re-checks the packaged sha.
#    Manual equivalent: npm run build:trusted && npm run sync:native-trusted
#    (run from apps/mobile).

# 2. web UI assets (unchanged pipeline):
npm run build:ui -w @keeco/mobile
npx cap sync android

# 3. build + tests (SDK 36, Java 21, Gradle user dir .local/android-toolchain/gradle-user).
#    APP-SCOPED targets only — do NOT run an unscoped/all-module assemble:
#    capacitor-cordova-android-plugins is a GENERATED empty-library project
#    with its own stale Kotlin duplicate-class issues that are NOT a KeeCo
#    app dependency failure; it is not edited or masked. These exact
#    targets are the reproducible, verified set:
cd apps/mobile/android
./gradlew :app:assembleDebug
./gradlew :app:testDebugUnitTest               # JVM: TrustedWire/SqlScript/TrustedSettlements/KeecoNativeBridge
./gradlew :app:assembleDebugAndroidTest
./gradlew :app:connectedDebugAndroidTest       # instrumented (dedicated empty emulator only)

# 4. install:
adb -s emulator-5580 install -r app/build/outputs/apk/debug/app-debug.apk
```

Note: `cap sync` may regenerate `assets/public` and config files; all native
hardening lives in Kotlin/Java sources and `assets/keeco` (outside `public`),
so it survives a sync. The `verifyTrustedBundle` Gradle task fails the build
if the packaged bundle is missing, stale, or does not match
`dist-trusted/trusted-identity.js`.

## Expected assertions

JVM: JSON bounds/safe-integer rules + strict RFC 8259 number grammar
(`01`/`1.`/`.5`/`+1`/`1e` refused); SQL tokenizer (quoted/comment
semicolons, multiline, tail garbage, `WITH` refusal, block-comment token
separation, CREATE TRIGGER / TEMP TRIGGER refusal, one-statement
`execute`); settlement validation (4-key envelopes, closed vocabulary,
bounded details, strict `1.0` parse incl. overflow refusal); bridge envelope
catalog with the SHARED failure codes (`mobile_bridge_protocol_incompatible`,
`mobile_bridge_envelope_too_large`, `mobile_bridge_unknown_operation`,
`mobile_bridge_cursor_invalid`), truthful readiness-derived capabilities.

Instrumented (real SQLite/Keystore/QuickJS/WebView): quoted/comment
semicolons + block-comment token separation + TRIGGER preflight refusal +
non-portable param refusal (Boolean/NaN/Infinity/unsafe integer); whole-or-
nothing migrations; BEGIN/ROLLBACK; precise `changes`; read detection; 2^53+
integer refusal; blob roundtrip; repeated close; second-owner refusal;
keystore create/encrypt/reopen/decrypt, tamper ⇒ CORRUPT (not UNAVAILABLE),
missing key entry ⇒ INVALIDATED, failed replace keeps the previous
ciphertext, bounded envelope refusal; **real bundle execution** (initialize →
`account.bootstrap` → `account.current`, restart over the same file ⇒ SAME
default account id, deadline skip, suspend admission refusal, resume, close
releases the binding); WebView (capture on UI thread, assert on
instrumentation thread; JSON-quoted evaluateJavascript results decoded):
`androidBridge` / `CapacitorCookiesAndroidInterface` /
`CapacitorHttpAndroidInterface` undefined, `keecoChannel` +
`window.__keecoNativeBridge` present, `host.describe` round trip with
`local_execution=false` and capabilities matching native readiness, reserved
`/_capacitor_file_/` route denied (403 or network-blocked), ENCODED
reserved route (`%5Fcapacitor%5Ffile%5F`) and `..%2F` traversal denied,
foreign iframe never navigates; **real lifecycle** (TrustedLifecycle
instrumented — DEDICATED EMPTY EMULATOR ONLY: these tests drive the app's
real production identity database and are cleared/uninstalled at
acceptance; never run them on a personal daily device): startup converges
to READY backed by a REAL non-null UUIDv7 default account with the async
entry points returning to the caller in milliseconds (no UI blocking),
activity recreation keeps the same host, real Lifecycle.State
CREATED/RESUMED background/foreground keeps the same default account,
finish/relaunch in the SAME process converges to READY with the SAME
persisted account id.

## Security decisions (summary)

- Standard Capacitor plugin transport removed at the object level
  (`androidBridge` WebMessageListener + all three JS interfaces) ⇒ every
  standard plugin call — including WebView serverpath mutation, HTTP and
  cookie plugins — is uncallable from the page, not merely JS-disabled.
- Exactly one named channel `keecoChannel`, allowed origin the EXACT
  `https://localhost` (default port only — not `127.0.0.1`, not any port),
  main-frame-only, platform-provided origin/frame values (never JS-claimed).
- MainActivity preflights WEB_MESSAGE_LISTENER + DOCUMENT_START_SCRIPT
  BEFORE Bridge construction (a plugin load() exception can be swallowed by
  Capacitor's registration; the activity gate cannot).
- Hardened interception before the local server: reserved Capacitor
  file/content routes, non-local hosts/schemes/non-default ports, encoded
  traversal (`..`, `%2e`) all denied (403); a ServiceWorkerClient guard
  (ServiceWorkerControllerCompat + ServiceWorkerClientCompat) denies
  non-local origins, file/content schemes, reserved routes and encoded
  traversal in the SW context too (belt-and-braces beyond
  `resolveServiceWorkerRequests: false`); external navigation only for
  main-frame, user-gesture (`WebResourceRequest.hasGesture()`), non-redirect
  loads, opened via a VIEW intent outside the app (a missing handler is
  swallowed; the denial still stands — the WebView never loads it).
- Lifecycle honesty: host admission is atomic (bound check + insert under
  one lock); suspend closes admission immediately and resume reopens it only
  after the engine actually resumed; close is idempotent, joinable and
  retryable, abandons remaining waiters truthfully and stops its own
  executors only on real success; lifecycle Promises are deadline-bounded
  natively (quickjs' eval timeout only bounds executing JS) with
  outcome-unknown reporting and realm quarantine; a failed close retains
  the orphan binding for explicit retry — never a second engine on the same
  file.
- Process-owner lifecycle honesty: the application bootstraps the ONE
  trusted host and the SAME shared default account entirely off the UI
  thread through a single serialized coordinator (start/pause/resume/finish
  land in submission order; NO `.get()` ever runs on the main thread).
  Readiness is GENERATION-FENCED: every lifecycle request synchronously
  demotes READY to NOT_READY and bumps a transition generation — a pending
  pause/resume can never expose a stale READY, and only the LATEST
  transition may publish READY (after real account revalidation); an older
  queued operation's result is discarded. Pause closes admission
  IMMEDIATELY on the caller thread (the native suspended flag is
  synchronous and non-blocking). Resume revalidates (`account.current`)
  and re-bootstraps when the session is not live — an early-background
  startup or a finish/relaunch in the same process converges to the ACTUAL
  state without a process restart. Finishing an activity KEEPS the
  suspended host (authority preserved); the persisted SQLite identity makes
  a fresh process bootstrap the same default account. A failed adoption
  retains an orphan raw binding (typed close-retry on next open — the
  registry can never be silently wedged); a failed host close retains the
  orphan host the same way; release clears readiness (never a stale
  READY); typed errors are logged without payload data; no silent success.
- The app really initializes: readiness is truthful at every transition and
  requires a REAL non-null sanitized accountId (`account.current` with
  ok+null result means NO session and must bootstrap, never READY);
  lifecycle transitions follow the engine's own serialized `state()`
  (constructed/ready/suspended/closed/closing/close_failed) so a resume of
  an already-ready engine is skipped, not exception-swallowed, and
  initialize failures on a genuinely new engine are preserved;
  `host.describe` capabilities derive from that readiness and
  `local_execution` is always false (identity-only QuickJS). The blank
  screen after startup is the KNOWN phase-5 gap: the shared UI still calls
  backend HTTP endpoints (auth-mode/me/model-hub) that have no server here
  — to be wired through the native bridge seam next, never faked with null
  successes.
- Mixed content off; file/content access off; stale persisted
  `serverBasePath` cleared each start; service-worker resolution disabled in
  `capacitor.config.json`.
- Trusted bundle lives under `assets/keeco/` (native-private), never under
  `assets/public/`; sha256-pinned by the Gradle build.
- `allowBackup=false`, full data-extraction exclusions, FileProvider
  narrowed to a dedicated `exports/` dir only.
- Keystore plaintext exists only inside `KeecoKeystore`; envelope writes are
  atomic (tmp+rename); failures are typed, never raw platform text.

## Honest gaps / next shared-domain blockers for chat

This slice ends at "native facilities + boundary". The user-visible goal
(real conversation) still needs:

1. **Account/session wiring into the shared UI**: ~~nothing in the UI yet
   drives `account.bootstrap`/`account.current` through the native host~~ —
   DONE in phase 5a (see below): the shared UI now boots to the REAL local
   default account through the native bridge, and every unbacked API path
   answers typed unavailability. Session/Run/model remain the next gap.
2. **host.events**: honestly `mobile_bridge_operation_unavailable` today.
   Wiring session/Run/model/stream requires extending the native
   operation catalog (still bounded) with the shared host seam in
   `host/native-bridge-host.ts` — plus a real event source.
3. **Network/model domain**: no networking, no Run/Session/message code in
   Kotlin (by instruction, none belongs there). The server-facing shared
   code must run through the trusted engine seam or the bridge catalog
   before any chat works offline.
4. **Instrumented evidence is supervisor-run**: no build/test was executed
   by Claude in this phase; the assertions above are expectations, not
   results, until the emulator run reports them.

## Phase 5a (2026-10-23): trusted account wired into the shared UI

Source-only slice (verification is the supervisor's unified run):

- `src/client/shared/api/mobileNativeTransport.ts` (NEW, browser-safe): the
  shared UI's one seam to the native trusted host. Activates ONLY when the
  injected carrier answers `host.describe` with `verified_mobile_runtime`
  true; without a carrier every request flows through the original fetch
  path (web/desktop byte-for-byte unchanged). Maps exactly three paths —
  `GET /api/public/v1/auth-mode` → `{mode:'local-default'}` (this host's
  real posture), `POST /api/v1/auth/local-default` → bridge
  `account.bootstrap`, `GET /api/center/v1/me`|`/api/v1/me` → bridge
  `account.current` mapped to the shared `MeResponse` from the REAL
  owner-user view (roles verbatim, nothing synthesized). Every other
  `/api/*` path answers a typed 503 `mobile_native_unavailable`; the
  collaboration runtime refuses its localhost WebSocket typed while a
  carrier exists (`ApiError 503`), so nothing silently loops on a socket
  that has no server.
- `src/client/shared/api/client.ts`: `apiResponse` consults the transport
  first; null ⇒ previous behavior.
- `apps/mobile/src/native-bridge.ts`: protocol v1.1 — `account.bootstrap` /
  `account.current` added with strict payloads (bootstrap: null or
  `{userAgent ≤256}`; current: null).
- `apps/mobile/android/.../KeecoNativeBridge.kt`: the two account ops join
  the catalog and forward to the LIVE held trusted engine
  (`TrustedHostHolder.invokeIfHeld`, NEW — creates nothing, blocks nothing).
  Honest refusal ladder: malformed payload → not READY / not held
  (`mobile_bridge_operation_unavailable`) → engine refusal mapped to
  `mobile_bridge_operation_failed` with FIXED per-code details (engine
  detail text never crosses). `handleMessage` now answers through a reply
  callback (account settlements are async on the engine queue);
  `KeecoBridgePlugin` posts every reply through one main-thread handler.
- `packages/identity` (neutral, portable): `SqliteAccountIdentityStore.ownerUser`
  - `AccountOwnerUserView` — read-only derivation of the owner-user row
    (`identity_accounts.owner_user_id` → `identity_users`) the trusted view and
    the UI `/me` consume; same schema, same authority, no second store.
- `apps/mobile/host/trusted-entries.ts`: the sanitized account view now
  carries `email` + `ownerUser` (see TRUSTED-ABI.md §4); the session token
  still never crosses the ABI.
- Tests (written, not run): `tests/mobile-native-account-transport.test.ts`
  (real bundle in a bare VM: real `tenant_admin` projection, UUID-v7 ids, no
  `acs_` leak, restart same account, corrupt roles → empty list, dangling
  owner → null), `src/client/shared/api/mobileNativeTransport.test.ts`
  (web-default null, capability-gated activation, the three mappings,
  honest 401, typed 503 for unbacked paths, foreign-key carrier typed
  failure), updated `KeecoNativeBridgeTest.kt` for the reply-callback API +
  the account refusal ladder.

Still NOT done (next milestones, honestly): session list/create/history
persistence (portable SqliteSessionStore in the trusted bundle), Run
execution + model gateway streaming (bounded native HTTPS facility, model
settings via Keystore), and every UI surface beyond authentication renders
the typed unavailable state rather than working chat.

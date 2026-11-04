# KeeCo iOS native host — supervisor review and verification (2026-10-22)

The native container now builds with the iOS SDK and its isolated simulator
suite passes. **This is not a completed standalone KeeCo iOS application.**
The shared React assets and portable business runtime are not integrated;
normal product startup, local account use and task execution are not accepted.

## Implementation and ownership

App implementation was authored by Claude Code using `zai/glm-5.3`; Codex
reviewed it and ran verification. Phase 3B–3G result records confirm that
model and no tool permission denials. Claude had only source read/edit tools;
compilation and tests ran after each static handover, not during editing.
Raw model logs remain ignored under `.local/ios-goal/`.

Worktree: `/Users/zhpeng/.codex/worktrees/ios-app-goal/KeeCo`, branch
`codex/ios-app-goal`, baseline `99332e22382bb23b65bed205e0c2988d92ba0216`.
Native checkpoints: `f772c17e` (native adapters), `f43c5b7f` (lifecycle and
container scaffold). Shared-owner changes were reviewed and imported without
reimplementing their business authority:

| Shared source commit | Local adoption | Content |
|---|---|---|
| `a9f9e3a8ec878a4ff20acb3fbc0c0ab80e939b6c` | `91ad9287` | native-bridge/1.0 |
| `2c2bb5917c464f81263f5a3ae1eac7f115197367` | `c28fb9e9` | bridge negative-fixture types |
| `d8f55a413d6b7790c4b3b8080832d664bf89666a` | `4709d468` | portable identity and exact Capacitor pins |

No main-workspace service, daily database, cloud configuration, production
resource, remote branch or published release was changed by this verification.

## Toolchain and project

- Full Xcode 26.6, build 17F113, installed at `/Applications/Xcode.app`.
  Official application signature verification and first-launch checks passed;
  global `xcode-select` resolves its Developer directory.
- iOS 26.5 SDK and arm64 simulator runtime 23F77 are installed. CLI runtime
  installation alone initially left the build destination unavailable; Xcode
  Components completed platform-support installation/registration, after
  which the actual compiler ran. Prior Apple download 403 root cause remains
  unproven; that download obstacle is resolved.
- SPM pins Capacitor 8.5.3 to revision
  `4c7f346d16196e21fbe23d4a7a6fc7af62af6742`, matching shared npm pins.
  `App/App.xcodeproj` is the entry point; obsolete CocoaPods artifacts were
  removed. Deployment floor remains iOS 15.0.
- Normal `Debug` and `Release` keep product startup. Only `NativeTests`
  defines `KEECO_NATIVE_TEST_HOST`, omits production bootstrap and displays
  an empty native test host. The test configuration is not a product UI or
  evidence of product startup success.

## Executed verification

All paths below are relative to the isolated worktree. Logs/results are local
ignored evidence, not committed generated artifacts.

| Check | Result | Evidence |
|---|---|---|
| Final normal Debug simulator build | Passed | `.local/ios-goal/phase3g-ios-debug-build.log` |
| NativeTests build, installation and execution | **125 passed, 0 failed, 0 skipped** | `.local/ios-goal/phase3g-native-tests.xcresult`, `phase3g-native-tests-summary.json` |
| Real iOS SecItem round-trip | Passed in simulator | `phase3g-native-tests.log`, `KeeKeychainStoreTests.testRealSecItemBackendRoundTripWhenEntitled` |
| Optimized macOS native host runner | 131/131 passed, 0 failed; one macOS SecItem environment skip | `phase3f-compile.log`, `phase3f-behavior.log`, `phase3f-behavior-evidence.json` |
| Shared TypeScript build | Passed | `shared-build-test.log` |
| Shared bridge/entry/PWA/identity adoption tests | 87 passed across 5 files | `shared-adoption-tests.log` |
| Portable identity dependency closure | 34 modules, no Node builtins, pg or Cordis | `shared-identity-closure.log` |

The dedicated iPhone 17 simulator ran iOS 26.5 and booted in 32 seconds on
first initialization. That is environment setup timing, not application launch
performance. Tests used fresh owned directories, injected fake/unique Keychain
services and non-persistent WK data stores. The real Keychain fixture cleaned
its own item. Mac fixture roots were verified empty and removed. The dedicated
simulator is removed after verification; no existing user simulator is reused.

The first simulator suite produced 8 failure records over 125 tests. Review
identified five unawaited-XCTest-expectation failures, one assertion excluding
an explicitly emitted shutdown notification, and two assertions showing that
SPA fallback concealed a symlink refusal as not-found. These were corrected
without dropping positive/negative cases. The entire suite then passed.

Actual build fixes included project source/resource references, iOS 15 API
availability, ambiguous WebKit selectors and upstream MainActor constraints.
Source comments or a successful standalone typecheck were not substituted for
the final Xcode build and installed XCTest execution.

## Verified native scope and limits

- SQLite has typed/bounded values, prepared statements, exact bind counts,
  integer-exactness checks and process-local ownership. Tests do not establish
  cross-process ownership guarantees for an extension or another runtime.
- Private files use an anchored directory descriptor and reject traversal,
  symlink and non-regular-file cases. Public WK assets are confined to the
  bundled public tree; reserved Capacitor file/HTTP routes are refused.
- Keychain uses the platform backend with explicit error classification and
  no weak secret fallback. Simulator success does not verify physical-device
  lock/data-protection transitions.
- JavaScriptCore bindings live in the trusted serial executor, not the web UI.
  Typed-array offsets/empty values and explicit teardown are covered. The
  current engine candidate is not the shared asynchronous business ABI.
- Real WK fixtures verify main-frame/origin/web-view checks, envelope bounds,
  routed plugin methods and asset refusal. Same-origin code acting through
  the parent executes as the parent; hostile same-origin script isolation is
  not claimed. The production Capacitor view-controller assembly is not yet
  exercised through product startup because shared public assets are absent.
- Lifecycle tests cover startup/shutdown races, per-call stop confirmation,
  cancellation, bounded pending work and deadline outcomes. A timed-out drain
  does not claim work stopped. Scene forwarding and compile-time test-host
  wiring are checked separately; these do not prove actual product background
  recovery or shared reauthorization. iOS termination callbacks are best-effort;
  durable on-disk data survives process termination.

## Phase 4A: actual shared trusted-ABI adapter (staged, NOT yet verified)

Stage scope (edit-handover only; nothing below is claimed built, run or
passed — supervisor verification pending): the ACTUAL shared trusted ABI on
JavaScriptCore, as a NEW native adapter only. Production wiring is
deliberately unchanged (the phase-3 candidate `KeeTrustedEngine` runtime
still boots); the switch is a later phase after this adapter qualifies.

- `App/TrustedCarrier/keeco-trusted-carrier.ts` + `build-carrier.mjs`: a
  tiny iOS-owned TypeScript carrier and esbuild prepare step that bundle
  the SHARED trusted entries (the real `keecoTrusted` bundle), the shared
  reference host (`adoptTrustedBundle` + shared validators, serialized
  chain, admission bounds, deadline contract, minted callIds) from SOURCE
  into `App/Generated/keeco-trusted-carrier.js` (git-ignored). The carrier
  adds only the JSC seam: Promise outcomes cross as native block callbacks
  via REAL microtask drains. Correlation: the shared host is the ONLY
  callId authority — the native invoke token is an opaque request
  correlation, never a prediction or mirror of the shared private counter
  (an invalid-JSON payload is refused before the shared host sees
  anything, so later calls correlate normally). Failures cross sanitized:
  shared closed-vocabulary codes, details only from a whitelist of the
  shared modules' own fixed strings, fixed adopt-refusal reasons (the
  shared host's ABI-mismatch message interpolates bundle-provided
  abiVersion and is never transported). The script
  writes only its own output dir; graph rules mirror the shared build (no
  Node builtins/pg/Cordis; pinned uuid browser RNG present).
- `App/KeeCo/KeeTrustedAbiEngine.swift`: the native adapter over that
  artifact. ONE serial queue for all JS (promise callbacks included);
  native deadline timers on their own queue hopping to it; completions
  dispatched to main exactly once. Facilities are exactly ABI 1: exclusive
  SQLite with the shared `{read,rows,changes}` execute shape and a
  THROWING close (`KeeSqliteDatabase.closeReportingFailure()` — the silent
  idempotent `close()` is preserved for the phase-3 runtime), CryptoKit
  SHA-256 over the realm's SHARED encoder bytes, SecRandom CSPRNG
  (in-place same-object fill, WebCrypto bound, fixed redacted failure, no
  fallback), 32-byte base64url tokens, and an injectable epoch clock.
  Deadlines are monotonic absolute due dates captured at PUBLIC
  submission: native queue waiting consumes the budget — a call already
  past its due date when its queued block starts refuses WITHOUT any JS
  or SQL, and the REMAINING budget (never a fresh full one) crosses to
  the shared host (an injectable monotonic clock, distinct from the
  identity epoch clock, makes queue expiry deterministic in tests).
  Lifecycle admission (64) is reserved under the caller-thread state lock
  BEFORE dispatch — a blocked engine queue cannot accumulate unbounded
  native lifecycle blocks — and released exactly once on every terminal
  path (early refusal, completion, timeout, teardown); the native
  lifecycle deadline (120s default, injectable as a bounded test seam)
  likewise counts queue time and never claims closed/stopped. Cancellation
  is honest NATIVE-LOCAL delivery suppression by the returned native
  token, arbitrated atomically under that same lock: a still-queued call
  skips submission entirely (zero JS/SQL), a running call reports
  `trusted_cancelled` with outcome-unknown honesty — committed DB work is
  never claimed undone — and a settlement that already computed reports
  `already_settled` and keeps its original outcome (the call-record
  state machine removes every mark at its single outcome, so no stale
  suppression set can exist, and no engine-level cancel is claimed across
  this seam).
  Raw-resource ownership is honest end to end: close succeeds only when
  the raw SQLite binding is actually released (native completes the
  release itself if the shared engine resolved while the binding was
  still open), and failed releases stay retryable with honest `isClosed`
  facts. A
  `patchSource` fixture seam (off in production) lets the conformance
  tests express conditions the real bundle cannot.
- `AppTests/KeeTrustedAbiConformanceTests.swift`: runs the REAL generated
  artifact on the simulator against real exclusive SQLite files in owned
  temp dirs with an injectable clock: UUIDv7 bootstrap + shared-minted
  callId correlation (shape-asserted, never predicted), sanitized views
  (exactly `{accountId, displayName}`), same account across close/reopen
  and concurrent bootstrap, session expiry (null current, typed
  re-bootstrap refusal, never silent re-login), invalid-payload and
  invalid-deadline refusals that do not disturb subsequent calls, native
  token uniqueness under concurrency, suspend gating/resume
  revalidation, the pre-dispatch lifecycle admission bound (a
  fixture-gated engine queue, 65 lifecycle submissions: caller-thread
  overflow refusals observed while the queue is still blocked, then every
  accepted callback exactly once and slot reuse proven by later
  suspend/resume), cancel-before-submission (a queued bootstrap
  cancelled behind a gated queue delivers `trusted_cancelled` with ZERO
  identity SQL — `account.current` still null), the
  settlement-before-cancel race (an engine-queue barrier proves the
  settlement computed while its main-queue delivery has not run: cancel
  returns `already_settled` and the ORIGINAL success stands, one
  callback), a queue-consumed invoke deadline (an injected monotonic
  clock advanced past the due date while the call was queued: typed
  deadline refusal, no SQL), and a genuinely-UNRESOLVED lifecycle
  Promise with the engine queue FREE — a fixture patch whose drain
  resolves only through a fixed native-released control function
  (completion provably absent before the release, present after; its
  short-deadline timeout refuses outcome-unknown without claiming
  closed/stopped; fixture-scoped Promise-adapter proof, the actual-bundle
  positive coverage retained), drain ordering proven against a genuinely-pending REAL
  entry (a fixture-stalled statement, not a race), close abandonment
  (outcome unknown) + `trusted_already_closed`, deadline abandon, public
  token-based cancellation (`trusted_cancelled` with outcome-unknown
  honesty, `already_settled`/`unknown` facts), failed-initialize
  fail-closed release AND the retained-binding ladder (failed cleanup →
  explicit close retry actually releases the raw binding; never a fake
  success while `isClosed` is false), retryable close_failed, bundle
  refusals (no global / future major / malformed version / half engine
  surface), malicious-ABI/lifecycle redaction (no bundle- or
  error-provided text crosses), SHA-256 vectors + WHATWG lone-surrogate
  boundary, getRandomValues same-object mutation + 65537 refusal, and
  exact `{read,rows,changes}` BLOB-subview/text roundtrips. A missing
  generated artifact FAILS the tests (never a skip), and cleanup is
  registered at resource creation: close → verify `isClosed` → teardown →
  remove the owned directory (an open database file is never unlinked).
- Error taxonomy additions: `sqlite_close_failed`, `crypto_unavailable`
  (both fixed-detail, redacted). pbxproj: engine source, test source and
  the generated carrier resource registered; the missing-artifact build
  failure is intentional (prepare step documented in the iOS README).

## Phase 4B1: shared UI packaging + real Capacitor controller assembly (staged, NOT yet verified)

Stage scope (edit-handover only; NOTHING in this section is claimed built,
run or passed — supervisor verification pending; all three verification
layers below start UNVERIFIED for the new sources): the ACTUAL shared React
UI and config packaged as app resources, and focused tests proving the REAL
hardened `KeeCoBridgeViewController` assembly. Production trusted runtime
is deliberately still the old candidate engine; the switch to the qualified
shared-ABI adapter is phase 4B2.

- `App/prepare.mjs` — the ONE-COMMAND iOS-owned prepare
  (`node apps/mobile/ios/App/prepare.mjs` from the repo root): runs the
  shared web UI build (`npm run build:ui -w @keeco/mobile`), the phase-4A
  trusted carrier build, then copies `apps/mobile/dist-ui` VERBATIM
  (hierarchy preserved, every symlink refused) into
  `App/Generated/public`, and copies the shared `capacitor.config.json`
  BYTE-IDENTICALLY into `App/Generated/` after validating it (the
  byte-identical claim was superseded in 4B3 — the generated native config
  adds `packageClassList: []`; appId must
  be the canonical `ac.cn.tlaic.keeco`, `webDir` `dist-ui`, and NO
  `server.url`/`iosScheme`/`hostname` — the native shell pins the local
  origin by code and refuses config drift; the shared source file is never
  mutated). Missing `dist-ui/index.html` or config fail with clear
  messages. Removals happen ONLY inside the script's own `App/Generated`
  subtree; no user paths, no Capacitor sync (the hardened project is never
  overwritten), no Xcode edits.
- pbxproj: `Generated/public` is a FOLDER REFERENCE resource (the app
  bundle's `public/` keeps the real asset hierarchy) and
  `Generated/capacitor.config.json` a bundle-ROOT resource (where the
  pinned Capacitor sources read it), alongside the private
  `keeco-trusted-carrier.js` which stays at the bundle root and NEVER
  under `public/`. Building without the prepare step fails loudly on every
  configuration. `PRODUCT_BUNDLE_IDENTIFIER` aligned to the shared config
  authority `ac.cn.tlaic.keeco` (tests: `ac.cn.tlaic.keeco.tests`); no
  entitlements existed under the old id, SPM 8.5.3 pin and the iOS 15
  floor unchanged, test bundle-loader/module paths untouched.
- `KeeCoBridgeViewController`: no policy change — inspected against the
  pinned 8.5.3 sources, the phase-3 hooks already assemble on the REAL
  upstream path (`instanceDescriptor` → `webView(with:)` →
  `capacitorDidLoad`, all inside `loadView`, before `viewDidLoad` →
  `loadWebView`). Two small edits: the installed message guard is exposed
  as a READ-ONLY assembly fact (WebKit has no script-message-handler
  introspection; `@testable`-visible only, no debug/backdoor surface), and
  the absent-`public` log now names the prepare command instead of "until
  the shared owner ships it".
- `AppTests/KeeCapacitorAssemblyTests.swift` (new): resource tests pin the
  shipping shape on the ACTUAL test-host bundle (real `public/index.html`
  + unflattened `public/assets`, carrier and config at root and provably
  NOT inside the web-served `public/` tree, bundled config matching the
  shared authority with no server overrides); the controller test drives
  the REAL `loadView()` and proves the pinned immutable root/origin, the
  `KeePublicAssetSchemeHandler` on the local scheme (via WebKit's own
  configuration introspection), both delegate proxies, the message guard,
  AND an empty back/forward list — all before `loadViewIfNeeded()` lets
  the first navigation begin, which must then target the pinned local
  scheme. Missing prepare output FAILS (never skips). No fixture
  DB/Keychain/files; no production bootstrap under NativeTests.
- Verification layers distinguished (all pending): (1) BUILD — prepare
  + xcodebuild compile, (2) ASSEMBLY TESTS — the new suite plus the
  existing suites in NativeTests, (3) RUNTIME LAUNCH — an actual normal
  Debug launch on an owned simulator. None has been run for these
  sources. Shared-UI auth/chat remain an honest gap: the UI's HTTP auth
  paths have no server and none is faked or proxied.

Remaining phases:

1. ~~Adopt the shared local React build/configuration and add actual
   `public/` assets to app resources.~~ Staged by 4B1 above (verification
   pending — a placeholder page was never shipped as completion).
2. Adopt the reviewed shared asynchronous trusted-engine ABI and closed
   business bundle as the PRODUCTION runtime (the phase after the 4B2
   WebKit assembly repair: replace the old
   candidate engine; one SQLite/JSC owner queue; honest async close with
   stop confirmation; no duplicate account/session/Run logic). The current
   status-only shell does not create a local account or execute tasks.
3. Verify actual UI-to-host assembly, personal use without a server/login,
   persistence/restart, model/tool execution, approval, cancellation and
   foreground reauthorization. Add an authorized public system capability
   with a shared grant and durable receipt.
4. Perform physical-device installation/signing, data-protection transitions,
   production configuration startup and measured release UX/performance/energy
   checks. No signing identity, physical-device result or App Store publication
   is claimed. Complete shared Web/desktop integration regression separately.

Build/test commands and the explicit test-host distinction are in
`apps/mobile/ios/README.md`. Use a fresh task-owned simulator/container for
reruns and remove only those owned fixtures afterward. The full iOS goal
remains incomplete; these results accept the native verification milestone.


### Supervisor verification — shared ABI adapter, 2026-10-23

The phase-4A adapter is now verified independently against the actual shared
identity artifact adopted from `73d7a349985fcd15b92bc5cfc95936ab3894e895`.
All implementation changes were authored by local Claude Code `zai/glm-5.3`;
the supervisor performed static review, builds and isolated simulator checks.

- Normal `Debug` simulator build passed without the NativeTests boot override:
  `.local/ios-goal/phase4a9-debug-build.log`.
- Focused actual-JavaScriptCore conformance: **30 passed, 0 failed, 0 skipped**,
  including native queued cancellation, settlement-before-cancel, queue-consumed
  deadlines, pre-dispatch lifecycle bounds, controlled unresolved lifecycle
  Promise and honest timeout. Evidence: `phase4a9-conformance.xcresult` and
  `phase4a9-conformance-summary.json` under `.local/ios-goal/`.
- Complete native regression: **155 passed, 0 failed, 0 skipped**, including
  the prior 125 checks and real simulator Keychain roundtrip. Evidence:
  `.local/ios-goal/phase4a9-full-native.xcresult` and its summary JSON.
- Carrier preparation and strict TypeScript validation passed at phase4a3;
  the carrier has not changed since those checks. The 42-module artifact
  contains actual shared identity code and no Node/pg/Cordis dependency.

Positive identity cases use the actual shared engine, native SQLite,
SecRandom and CryptoKit. Malformed ABI, deliberately unresolved Promises and
injected resource failures are explicitly fixtures, not product behavior.
The timeout test does not claim that abandoned work stopped. Cleanup waits
for and asserts actual SQLite closure before deleting each owned fixture.

This accepts the adapter checkpoint only. Production `AppDelegate` still uses
the earlier candidate runtime; the normal build does not prove its startup.
The shared UI assets/config and qualified adapter must next be integrated
into the production path. UI authentication, sessions, Run/model execution,
public system capabilities, physical-device signing/install and measured
release behavior remain unaccepted. NativeTests intentionally boots a blank
test host, so 155 passing tests are not a standalone-app acceptance claim.
The task-owned simulator is retained temporarily for the next integration
stage; it must be removed after that stage. Daily user databases, files,
Keychain namespaces and services were not used by acceptance tests.


## Phase 4B2: real WebKit assembly repair (staged, NOT yet verified)

Supervisor phase-4B1 verification (evidence: `.local/ios-goal/`
`phase4b1-assembly.log` and `phase4b1-assembly.xcresult`): prepare PASSED
(1152 web files, exact sha256 mapping against shared `dist-ui`; config
byte-identical; carrier not under `public/`; 42-module graph PASS); the
SDK compile PASSED; the new assembly tests went 3/4 — the REAL-controller
test FAILED with `NSInvalidArgumentException`: "URL scheme 'capacitor'
already has a registered URL scheme handler"
(`KeeCapacitorAssemblyTests.swift:134`). That is a genuine WebKit fact the
old code assumed away: `setURLSchemeHandler(nil, forURLScheme:)` does NOT
deregister a handler, so the phase-3 hook-2 strategy (nil-clear then
re-register on the SAME configuration) cannot work, whatever the SDK
header wording suggested. The related doc/comment claims (controller
header, README) were wrong and are corrected in this phase.

The repair (small, WebKit-assembly only; production trusted runtime is
still NOT rewired — that remains the later phase):

- `KeeCoBridgeViewController` now uses BOTH public configuration hooks
  around upstream `prepareWebView` (pinned
  `CAPBridgeViewController.swift:292-300`: configuration hook → upstream
  scheme-handler registration → content-controller assignment →
  `webView(with:)`). `webViewConfiguration(for:)` retains `super`'s fully
  configured object PRISTINE and returns an independent scratch
  configuration carrying the same shared
  `WKPreferences`/`WKWebpagePreferences`/`WKWebsiteDataStore` instances
  and value preferences — upstream's asset-handler registration and
  content controller land on the scratch, which never backs a WKWebView.
  `webView(with:)` constructs the REAL WKWebView on the pristine object,
  transferring the EXACT upstream `WKUserContentController` (the real
  bridge scripts/handlers) and data store, and registers
  `KeePublicAssetSchemeHandler` as the FIRST local-scheme registration —
  no removal, no re-registration on one object, no exception swallowed,
  no private API. Unexpected hook order fails closed to a fresh, equally
  guarded configuration (logged). Upstream's `_capacitor_file_` handler
  provably never reaches the shipped view; all native routes stay
  restricted; the guard still completes before the first navigation.
- `KeeCapacitorAssemblyTests` controller test rewritten for the REAL
  UIKit lifecycle: a pass-through recorder over the actual hooks (each
  override marks and forwards only), with `view` ACCESS — not a manual
  `loadView()` call — driving the genuine loadView/viewDidLoad sequence.
  Ordering is proven by hook marks (capacitorDidLoad COMPLETE before
  viewDidLoad, inside which the first navigation is requested), not
  synthetic timing; the scheme-handler (WebKit's own
  `urlSchemeHandler(forURLScheme:)`), both delegate-proxy and
  message-guard assertions are unchanged in strength; the first
  navigation must still target the pinned local scheme, then
  `stopLoading()` releases the view.
- `App/prepare.mjs` root checks (phase 4B2 correctness of promised
  ownership): BEFORE either build runs, the script's own `Generated`
  root must be a real directory (created if absent, never a symlink
  path) and the shared `dist-ui` root, if present, must not be a symlink;
  the `dist-ui` root is RECHECKED after the shared build (an lstat of
  `index.html` resolves nothing about a symlinked parent). No shared
  source is touched and removals stay confined to the owned
  `Generated` subtree.

Verification layers for these NEW sources (all UNVERIFIED until the
supervisor runs them): (1) BUILD — prepare + SDK compile; (2) ASSEMBLY
TESTS — the 4-test suite including the rewritten controller test;
(3) RUNTIME LAUNCH — an actual normal-Debug launch, still a separate
later step. No test-pass or build claim is made in this section.


## Phase 4B3: startup prompt/config repair (staged, NOT yet verified)

Supervisor phase-4B2 verification (evidence: `.local/ios-goal/`
`phase4b2-assembly.log`, `phase4b2-launch.png`): prepare PASSED (1152
web files / 42 modules), SDK compile PASSED; the REAL controller now
constructs without the scheme-handler exception and every
hook-order/handler/proxy/guard assertion passed (assembly 3/4, the
navigation waiter itself timed out after 10s while the final
`web.url` scheme assertion held). A normal Debug build PASSED and the
app launched on the task-owned simulator (bundle `ac.cn.tlaic.keeco`)
and stayed alive — but the screenshot shows a native text-input ALERT
with the literal `{"type":"CapacitorCookies.isEnabled"}` blocking the
first page. The launch log also carried
`Error registering plugins: DecodingError.keyNotFound packageClassList`.

Root cause and the narrow repair (edit-handover only; all layers below
UNVERIFIED for the new sources; production trusted runtime still NOT
rewired):

- Prompt channel: Capacitor's bundled `native-bridge.js` probes the host
  SYNCHRONOUSLY through `prompt()` on iOS — `{"type":
  "CapacitorCookies.isEnabled"}` (native-bridge.js:380-386) and
  `{"type":"CapacitorHttp"}` (:453-459), where only an exact 'true'
  return enables the cookie/fetch patches; upstream
  `WebViewDelegationHandler.swift:271-307` then services
  `CapacitorCookies.get`/`.set` as a hidden cookie channel. The old
  `KeeUIDelegateProxy` presented EVERY prompt as a plain alert, which
  (a) blocked startup on the probe dialogs and (b) would have leaked
  cookies had they been answered. The proxy now answers the two exact
  probes with a fixed 'false' IMMEDIATELY (no dialog, no native data or
  network access) and REFUSES cookie get/set prompts with an empty
  answer (no upstream call, no read, no mutation); parsing is bounded
  with exact-`type` matching (a small JSON object whose `type` value must
  equal a recognized string exactly — never prefix granting; keys beyond
  `type` are not required and the fixed answers never depend on them —
  wording corrected in 4B4). Ordinary panels keep plain-alert
  behavior, and when no presenter/window exists ANY panel completes
  immediately with the cancellation/default result — the old
  `present(nil)` silently abandoned the completion handler and stalled
  JavaScript forever. Completions fire exactly once on every path.
- Tests: focused REAL-delegate-path tests added to
  `KeeCapacitorAssemblyTests` — a real windowless WKWebView
  (non-persistent store) with the proxy installed, whose own JavaScript
  calls `prompt()`: the two exact startup probes must return 'false'
  (and a prefix-alike type must NOT), cookie get/set must be refused
  with '' while a planted fixture cookie neither surfaces nor mutates,
  and ordinary prompt/confirm/alert must complete immediately
  (cancellation results) with no presenter. The controller navigation
  proof no longer uses a KVC string predicate: a typed run-loop wait
  for the load to actually FINISH (with url/isLoading/progress
  diagnostics on failure), then `document.readyState` evaluated in the
  loaded document must return 'complete' — which also proves the
  startup probes completed, since a stalled prompt() would keep the
  load from finishing. All hook-order/guard assertions unchanged.
- Config: the runtime `capacitor.config.json` is a GENERATED native
  config — the validated shared field values plus an explicit
  `packageClassList: []` (the bridge's RegistrationList requires the
  key; a missing one aborts plugin registration, per the launch log).
  The shared source must NOT set `packageClassList` — rejected loudly
  instead of auto-enabling unknown native plugins. An empty list means
  no ADDITIONAL auto-registered native plugin: upstream always
  registers its builtin plugins in
  `CapacitorBridge.registerPlugins()` (CAPHttp/CAPConsole/CAPWebView/
  CAPCookies/CAPSystemBars — clarification corrected in 4B4); KeeCoHost
  is the only WEB-ADMITTED plugin route (registered manually by the
  controller, with the message guard denying every builtin route except
  the explicit KeeCoHost status call), not literally the only
  registered plugin. The earlier byte-identical-artifact claims (README,
  this doc, config test comments) are corrected; the shared source is
  still never mutated and no cap sync runs.

Verification layers for these NEW sources (all UNVERIFIED until the
supervisor runs them): (1) BUILD — prepare (now emitting the generated
config) + SDK compile; (2) ASSEMBLY TESTS — the expanded suite
(controller test, three prompt-channel tests); (3) RUNTIME LAUNCH — an
actual normal-Debug launch reaching the first page without any native
startup alert. No build or test success is claimed here.


## Phase 4B4: fixture lifetime repair + navigation-design context (staged, NOT yet verified)

Supervisor phase-4B3 verification (evidence: `.local/ios-goal/`
`phase4b3-assembly.log`, `phase4b3-launch.png`): prepare PASSED
(42 modules / 1152 files), SDK compile PASSED. Of the 7 assembly/prompt
tests, 4 passed — including the REAL controller test with actual DOM
`complete` readiness and every guard/order check. The 3 new prompt
fixture tests failed on a fixture defect, not a product defect: WKWebView
holds its UI delegate WEAKLY, and the tests' destructuring
`let (web, _) =` dropped the ONLY strong proxy reference, so WebKit lost
the delegate and JS prompts returned null. The normal Debug build,
install and launch PASSED on the task-owned simulator; the screenshot
shows the ACTUAL shared React UI with no startup alert. The visible
fixed-sidebar/top-safe-area overlap is recorded as a BASELINE GAP for
the navigation design below, not an acceptance item. The business host
is still the old candidate; no account/Run usability is claimed.

New user-authorized design context (read in full, verbatim copy):
`docs/plans/2026-10-23-mobile-navigation-design.md`. The shared UI
(including the new phone bottom 会话/应用/我的 primary navigation, the
on-demand project/session overlay, the in-session 对话/工作区 local
switch, keyboard-hides-bottomnav behavior and wide-tablet sidebars)
remains ANDROID-owned; iOS does NOT build parallel Swift menus or TS
pages. iOS owns keyboard, safe-area, window, edge-back-gesture-cancel
and system-return/system-UI-restore adaptation and their REAL evidence,
adopting the Android task's reviewed shared commit when it lands; shared
gaps go through the existing `ios-shared-requests.md`. No navigation
implementation happened in this repair; the current repair continues
ahead of that shared commit.

Narrow fixes in this phase (all UNVERIFIED until the supervisor runs
them):

- Fixture lifetime: the three prompt-channel tests now bind and retain
  the proxy (`defer { withExtendedLifetime(proxy) {} }`) with an
  `web.uiDelegate === proxy` identity precondition, so the real WebKit
  probes and cookie-isolation checks run against the REAL installed
  delegate. JS null from `evaluateJavaScript` arrives as `NSNull`, not
  Swift nil: the ordinary-prompt cancellation now asserts exactly
  nil-or-NSNull (no arbitrary result accepted). The cookie fixture uses
  a clearly test-owned name (`keeco-prompt-fixture`) instead of the
  generic `session`.
- Documentation corrections (no behavior change): `packageClassList: []`
  means no ADDITIONAL automatic native plugins — upstream always
  registers its builtin plugins in
  `CapacitorBridge.registerPlugins()`; KeeCoHost is the only WEB-ADMITTED
  native plugin route (via the controller's manual registration and the
  message guard), not literally the only registered plugin (prepare.mjs,
  README, the config test comment and the 4B3 section above all now say
  this). `capacitorSyncAnswer`'s parsing is described accurately as
  bounded with exact-`type` matching — keys beyond `type` are not
  required and the fixed refusal answers never depend on them.


### Supervisor verification — actual container startup, 2026-10-23

Phase4B4 focused assembly/prompt checks passed **7/7**, and the complete
native regression passed **162/162**, with zero failures or skips. Evidence:
`.local/ios-goal/phase4b4-assembly.xcresult`,
`phase4b4-assembly-summary.json`, `phase4b4-full-native.xcresult`, and
`phase4b4-full-native-summary.json` in the same directory.

The actual Capacitor controller now constructs its WKWebView with the confined
scheme handler registered first, preserves the upstream message controller,
and installs origin/frame/message/navigation guards before first navigation.
Real WKWebView tests confirm document DOM readiness, disabled native cookie/HTTP
startup probes, refused native cookie get/set, and completion of ordinary
dialog callbacks when no presenter exists. The three initially failing prompt
tests were corrected to retain the weakly held UI delegate and check JS null
as NSNull; their original security assertions remain.

The normal Debug build at phase4B3 passed and was installed/launched on the
owned iPhone17/iOS26.5 simulator. The actual React page rendered without the
internal-probe alert; evidence `.local/ios-goal/phase4b3-debug-build.log` and
`phase4b3-launch.png`. Phase4B4 changed fixture lifetimes/assertions and comments,
not this runtime behavior. The app was terminated after the screenshot.

The generated UI copy contains1152files matching the shared build. The final
native config preserves validated shared fields and intentionally adds an empty
`packageClassList`; it is not a byte-identical source-config copy. This adds no
automatically discovered plugins. Upstream builtin plugins remain registered,
while the message guard admits only the explicit KeeCoHost status route.
The trusted carrier remains a private bundle-root resource outside public/.

This is container startup acceptance, not standalone business acceptance.
Production still uses the candidate runtime; trusted account/UI/Run/model
integration remains incomplete. The screenshot shows the existing fixed left
navigation and top safe-area overlap, explicitly a baseline gap. The authorized
mobile navigation design `docs/plans/2026-10-23-mobile-navigation-design.md` is
copied verbatim and was read by Claude in phase4B4; shared UI remains Android-owned,
iOS adapters and actual navigation/state/keyboard/back-cancel evidence remain
pending. The owned simulator is retained for this ongoing integration stage.
(The "candidate runtime" sentence above was true when written; phase 4C1 below
supersedes it.)

## Phase 4C1: production runtime over the ACTUAL shared trusted engine (staged, NOT yet verified)

Checkpoint: HEAD `49f19936` cherry-picks shared `588fbec3311dccd30008f6f1968cca5894cb8a7d`
(account view `{accountId, displayName, email, ownerUser}` with persisted
`ownerUser` or honest null; token/digest stay private). The production
candidate runtime is REPLACED by the verified actual shared trusted engine;
the candidate `KeeTrustedEngine` is retired from the production path (the
file remains only for the macOS `HostChecks` runner and its dedicated unit
tests — non-production scope, never a fallback). The previous phase's
scheme-handler/message-guard/UI-probe fixes are untouched. Everything below
is UNVERIFIED until the supervisor runs it.

Changed contracts (iOS-owned only):

- `KeeTrustedAbiEngine.init` gains an optional INJECTED owner queue (default
  nil keeps the engine's own `co.keeco.trusted-abi` queue, so the standalone
  conformance suite is unchanged). Queue identity is a PER-INSTANCE
  `DispatchSpecificKey` (never a global marker): adoption while already on
  the injected queue runs `adoptLocked` inline instead of a same-queue
  `queue.sync` deadlock. `probeBarrierSync` guards the same way.
- `KeeTrustedRuntime` (rewritten):
  - `KeeCoContainer.standard` now names the ACTUAL artifact
    `keeco-trusted-carrier` (`keeco-trusted-core` is gone).
  - New `Facts`: `identityReady: Bool`, `engineStatus` as a derived string
    (`ready`/`unavailable`/`closed` — the candidate enum vocabulary
    `unavailable_no_bundle` etc. and the numeric
    `abiVersionExpected`/`bundleAbiVersion` are intentionally superseded),
    `abiVersion: String` (`"1.0"`, TRUSTED-ABI.md string form), plus
    `lifecycleFailureCode` (sanitized suspend/resume/close failure code).
  - Startup: open owned DB/files + injected-Keychain probe (unchanged),
    then adopt the actual carrier, await shared `initialize`, then shared
    `account.bootstrap`, re-checking terminal intent at EVERY async hop.
    Identity is published ready ONLY from a real successful sanitized
    account view (additive-schema check: nonempty `accountId`; `ownerUser`
    null or an object with nonempty `userId`); missing bundle / adoption
    refusal / initialize or bootstrap failure leaves an explicit not-ready
    reason and `identityReady == false` (phase `.running`, resources open —
    the lifecycle/admission invariants are preserved). No native UUID,
    account, session or role minting anywhere; no fabricated success; no
    HTTP backend. Partial opens tear down on supersession/terminal intent.
  - `invokeTrusted(_:payloadJSON:completion:)` (was `argumentsJSON`) now
    drives the actual engine asynchronously; settlement failures map to
    `runtime_unavailable` with the sanitized shared failure code; no
    engine → honest refusal. Admission/phase checks and the 64 pending
    bound, exactly-once main-queue delivery, cancel-vs-stop-confirm
    distinctness and the documented ordering guarantees are preserved.
  - Background: native admission closes synchronously, then the runtime
    awaits the ACTUAL shared `suspend` + `drain` with a monotonic bounded
    outcome — `DrainOutcome` gains `.failed(code)`; `.expired` still
    claims nothing. Concurrent backgrounds while a chain is in flight use
    the barrier semantics (documented). Foreground: admission reopens ONLY
    after the ACTUAL shared `resume` succeeds; a failed resume keeps it
    closed with the sanitized code and stays retryable (no invented
    refresh policy); a foreground while startup is pending reopens only
    HOST admission (never an invalid shared resume into a mid-initialize
    engine); failed/shut-down stays closed.
  - `shutdown(completion:)` now delivers an EXPLICIT
    `ShutdownOutcome`: `.closed` confirms BOTH the actual shared close and
    the raw SQLite closure; `.closeFailed(code)` is explicit
    failure/outcome-unknown with the handles RETAINED and retryable —
    facts never claim closed while the raw resource is open, and an
    already-closed engine retry maps through the raw handle's own closed
    fact. Persistent business data/keys are never deleted.
- `KeeCoHostLifecycle.shutdown` signature updated to the outcome type;
  callsites updated (`KeeCoAppHost`, `AppDelegate` best-effort ignore,
  scene-test recorder). `suspendForBackground`/`resumeFromBackground`
  forwards unchanged in shape.
- `KeeCoHostPlugin.statusFacts` reads the NEW facts: identity readiness
  from `identityReady`, `abiVersion` as the documented string, and a
  `capabilities` map that distinguishes the real local-identity capability
  from `unsupported` Run/chat/model. No secrets, session tokens, SQL or
  paths anywhere in the surface. The existing `getHostStatus` route is
  unchanged; no web-carrier/`__keecoNativeBridge` mapping exists yet
  (that is 4C2).
- `App/prepare.mjs` now runs `tsc -b packages/contracts` (via the
  workspace-installed TypeScript) BEFORE the UI build — a fresh adoption
  failed the UI test until `npm run build:test` produced the latest
  contracts exports. The root-ownership checks still run FIRST (before
  this prerequisite and both builds); no shared build script is mutated.
- Tests:
  - `KeeTrustedAbiConformanceTests.accountId` now asserts the exact
    ADDITIVE documented schema `{accountId, displayName, email, ownerUser}`
    and validates the real owner projection (`ownerUser` null, or exactly
    `{userId, tenantId, email, displayName, status, roles}`) while keeping
    the no-secret checks.
  - `KeeTrustedRuntimeTests`: candidate-ABI vocabulary assertions adapted
    honestly (identity-not-ready + string ABI version for the absent-bundle
    case; `engineStatus == "closed"` after shutdown); `invokeAndWait`
    renamed to `payloadJSON`; NEW real-carrier runtime tests over owned
    fixture DB/files + injected fake/unique-service keychain (cleanup only
    after an actual closed outcome): default account bootstrap + same
    account after reopen; the real shared suspend/drain/resume chain with
    admission gating; foreground-while-startup-pending (no invalid shared
    resume); shutdown during startup (terminal, explicit `.closed`,
    superseded startup reports terminal facts); session expiry through the
    injected epoch clock (honest `null` current, typed bootstrap retry
    refusal, no invented refresh); close failure through an injected
    close-refusing SQLite edge (explicit `.closeFailed`, raw handle
    retained and honestly still open, retry keeps failing explicitly).
  - `HostChecks/main.swift` adapted to the new facts vocabulary and the
    `payloadJSON` label; the runner compile list now includes
    `KeeTrustedAbiEngine.swift` (the runtime links the actual adapter).
- Docs: README runtime/prepare/runner sections and App/SceneDelegate/
  AppDelegate stale comments updated to the actual-engine truth; nothing
  claims built/tested/standalone-complete.

Out of scope (unchanged, honest): iOS web-carrier wiring for the shared UI
(`__keecoNativeBridge`, `account.bootstrap`/`account.current` over native
bridge 1.1) is phase 4C2; the shared UI/HTTP auth server gap stands; the
navigation design remains shared-owner with no parallel native menus; an
actual normal-Debug launch claim is NOT made here.

Expected verification (supervisor): `node apps/mobile/ios/App/prepare.mjs`
(contracts prerequisite + UI + carrier + Generated tree), the App scheme
NativeTests simulator test run (assembly/prompt, conformance with the
additive account view, and the runtime lifecycle suite including the new
real-carrier tests), and optionally the macOS HostChecks runner with the
updated compile list. No build or test was run during editing.

## Phase 4C1R1/R2: lifecycle-state, linearization and fixture repairs (staged, NOT yet verified)

Two static-review repair rounds over the 4C1 runtime before any build; the
supervisor's findings drove the changes. Everything below is UNVERIFIED
until the supervisor runs the build/tests.

- R1 (findings from `.local/ios-goal/phase4c1-static-review.md`, 10 items):
  `prepare.mjs` repoRoot/cwd repair (workspace-root execution for tsc/UI/
  carrier children); latest-intent reconciliation (intent + generation +
  single-flight reconciler, one attempt per generation); the close chain
  (queue-confined state machine, bounded waiters, explicit retry
  semantics); deadline/cancel binding; derived resource facts; reworked
  runtime tests over the real carrier.
- R2 (findings from `.local/ios-goal/phase4c1r1-review-notes.md`):
  - Busy-until-settled chains (finding 1): shared-suspend machine is
    `idle → suspending → draining → suspended → resuming → idle`;
    `.suspended` is entered only after the ACTUAL drain settles, and
    `.resuming` is held through the real post-resume `account.current`
    revalidation — a reconciler can never act on an unsettled chain. A real
    drain failure is recorded (`drainFailureCode`) and reported to every
    later background caller; never a stale `.drained`.
  - Linearized reopen (finding 2): `KeeAdmissionControl
    .transitionIfCurrent(to:while:)` evaluates the runtime's currency
    predicate (intent + phase + identity permission) UNDER the admission
    lock; `suspendForBackground` commits intent BEFORE closing admission;
    lock order is admission → runtime only, never reversed, and no
    admission callback fires while a runtime lock is held. Native policy
    only — no new domain authority.
  - Honest fixtures (finding 3): the controlled carrier patches now gate
    REAL lifecycle transitions — the gate defers calling the actual
    `engine.suspend`/`resume`/`drain`/first `account.current` invoke and
    settles with the real method's own result (a controlled FAILING drain
    fixture rejects on release). Installed-acknowledgement is
    deterministic: the new engine probe `probeCarrierControlInstalled`
    (TEST-ONLY presence check, does not consume) backs a bounded
    `waitForFixtureControl` helper; a queue barrier is used only where a
    barrier is genuinely the claim being tested. All seams are labeled
    TEST-ONLY, injected via `carrierPatchSource`, never WK eval.
  - Deadline honesty (finding 4): clock-first comparison before the
    remaining-budget subtraction (no unsigned wrap); public deadlines are
    range-validated BEFORE queueing (`deadline_ms_out_of_range` refusal,
    no coercion); the public default argument references the public
    `invokeDeadlineMs` constant; `ShutdownOutcome` case usage corrected
    to `.closeFailed` throughout.
  - Close/start ownership (finding 5): close-failure and superseded-start
    facts derive `sqliteOpen`/`privateFilesAvailable` from the ACTUAL
    live handles; a late startup callback no longer restarts a failed
    terminal close (only an explicit fresh `shutdown` retries); the
    unadopted teardown path awaits `engine.teardown` completion before
    dropping handles and claiming cleanup; recoverable handles are
    retained. Optional retention cleanups also applied: expired drain
    waiter boxes are pruned, and a settled `RequestToken` clears its
    engine binding.
  - New tests: held drain (chain busy, both waiters join the real
    outcome, phase probe asserts `draining`), controlled drain failure
    (later background inherits the honest `.failed`, recovery via real
    resume + revalidation), held `account.current` revalidation (phase
    probe asserts `resuming`, newer background wins after the real
    revalidation, no stale-readiness reopen), plus invalid-range deadline
    refusals (0, negative, over-cap) and the resequenced gated-intent
    tests on the deterministic installed-acknowledgement.
  - R3 (compiler/currency repair after focused Xcode exit 65): every old
    zero-argument test shutdown closure now takes the `ShutdownOutcome` and
    asserts the actual `.closed` where the outcome is the claim; the
    `transitionIfCurrent` result in `reopenHostAdmission` is explicitly
    discarded; `resumeFromBackground`'s idle/starting branch reopens
    admission through the SAME conditional currency mechanism (latest
    intent + fresh idle/starting phase under the admission lock), so an
    older foreground can no longer reopen past a newer background/terminal
    close that finished between its intent commit and its transition.
  - R4 (behavioral repair after the focused simulator run, 62/65 passed):
    (1) `accountViewReadiness` parses with `fragmentsAllowed` so the actual
    `null` account view classifies as `identity_absent` (previously
    misclassified `identity_view_invalid`); the expiry test now asserts the
    exact reason. (2) The corrupted-binding bootstrap refusal is preserved
    as its own honestly-named test (`trusted_entry_failed`), and the
    ownerUser:null readiness is now tested on ONE real runtime — the owner
    binding is nulled via owned-fixture surgery on the live database AFTER
    a real bootstrap, then real suspend/resume/revalidation exercises the
    actual shared resolve/ownerUser split (`owner_projection_unavailable`).
    (3) Post-shutdown refusal ordering restored for the asynchronous close:
    requests submitted AFTER a shutdown (captured at public submission)
    defer their refusal through the bounded close-chain waiters and are
    completed only after that close attempt's actual result — success or
    EXPLICIT failure, never restarting a failed close — consistently in
    `invokeTrusted` and `performAdmitted`; requests submitted BEFORE
    shutdown keep the immediate-refusal contract. New real-carrier and
    failed-close ordering tests keep `enforceOrder: true`.

## Phase 4C1 — supervisor verified native runtime integration (2026-10-23 03:14 CST)

The production runtime now adopts the packaged shared trusted ABI engine, initializes the actual local identity authority, and derives readiness from its real account/owner projection. Native lifecycle coordination preserves latest foreground/background intent, waits through suspend+drain and resume+account revalidation, retains resources on failed close, and confirms closure only after shared and raw closure. Queue waiting consumes invocation deadlines; cancellation reaches the actual engine call. Post-shutdown refusals follow the actual close attempt outcome. All implementation and tests were authored by Claude Code `zai/glm-5.3`; supervisor supplied review and ran verification only after static handoff. Final handoff R7 had zero tool permission denials.

Verified evidence at the final R7 source:

- One-command preparation passed: current contracts compilation, 1152 shared UI files, 42-module private carrier with no Node builtins/pg/Cordis, validated native configuration. Log: `.local/ios-goal/phase4c1r2-prepare.log` (no later preparation inputs changed).
- Focused actual simulator tests: **68/68 passed, zero skips** (30 shared ABI, 34 runtime, 4 scene). `.local/ios-goal/phase4c1r7-focused.xcresult` and `-summary.json`.
- Complete native regression: **181/181 passed, zero skips**. `.local/ios-goal/phase4c1r7-full-native.xcresult` and `-summary.json`. This includes actual iOS Keychain and WebKit assembly checks; no new macOS HostChecks pass is claimed.
- Normal Debug build (without the NativeTests startup bypass) passed; install and launch on owned iPhone 17/iOS 26.5 simulator succeeded. The process was alive at capture and then explicitly terminated. `.local/ios-goal/phase4c1r7-debug-build.log`, `phase4c1r7-debug-launch.png`.
- Read-only inspection after normal app termination found one `identity_accounts` row, one local-default binding, one owner user, account display name `default`, and one lowercase UUID-v7-shaped account ID. No session tokens, credential hashes or secrets were read. Evidence: `.local/ios-goal/phase4c1r7-debug-startup-evidence.json`.
- Owned test fixtures clean up only after actual closure. The R6 failed second-connection fixture was retained, then supervisor confirmed the runtime's closed outcome and no open descriptors before removing that exact directory; evidence: `phase4c1r6-retained-fixture-cleanup.json`. R7 uses the injected owner connection/queue and preserves the production single-owner guard. Current app temporary directory has no `keeco-ios-tests-*` remnants. Daily Mac SQLite, Keychain namespaces, service configuration and cloud resources were untouched.

Scope remains **native identity/runtime integration**, not a completed standalone app. The WebView `__keecoNativeBridge` account carrier is still absent; the normal screenshot consequently still shows the login entry, old fixed sidebar and top safe-area overlap. Next: wire the shared native-bridge dispatcher/account transport, adopt reviewed shared execution/navigation commits, and verify actual UI flows. Physical-device signing/installation, real-device lifecycle and release performance/energy remain unverified. The task-owned simulator remains available for the next integration phase; it is not yet the final cleanup checkpoint. No push or release was performed.

### Shared session/model catalog adoption — supervisor verification 2026-10-23 (pending final regression)

- Shared commit `3243f6c522b153e084880edec22328e087f6f941` adopted as `119baa5b`: same Session/Run/ModelCatalogService owners, native bridge1.2 / trusted ABI1.0. Native secrets facility remains absent; provider API key saving and model execution are not accepted capabilities.
- Claude `zai/glm-5.3` changed only the iOS carrier source-alias map, verified identical to the shared builder. Fresh dependency installation, backend build, trusted bundle, strict carrier types and prepare PASS. Carrier204 modules, no Node/pg/Cordis, pinned uuid secure RNG;1152 shared UI files.
- Shared targeted130/130, UI transport22/22, focused native68/68 PASS,0skip. Evidence: `.local/ios-goal/phase4c-shared-*`.
- Initial full native run: **180/181 PASS,1FAIL**, not accepted. `testLifecycleAdmissionBoundReservesBeforeDispatchAndReleasesOnce` exceeded60s. App spindump shows main thread at testline784 XCTest wait entering system/JSC processing; owner queue blocked inside test SQLite fixture semaphore awaiting mainthread release. Test-only repair moves queue gating outside JSC; Phase4C2 bridge authoring has NOT started.
- After XCTest exited65, the sole retained task fixture was verified unoccupied with lsof and removed. Evidence `phase4c-shared-stall-cleanup.json`; daily data untouched.

Shared adoption final regression: Claude replaced the SQL-callback semaphore with a test-only injected owner-queue gate (suspended before JSC starts, released via explicit completion/defer/teardown); production runtime unchanged. Static review retained all overflow/cancel/deadline assertions. Fresh full native rerun **181/181 PASS,0skip**, evidence `phase4c-shared-repair-full.xcresult` and summary JSON. Initial180/181 failure remains above as history. The alias/source adoption checkpoint is accepted; actual UI bridge, native secret facility, model execution and complete chat remain outstanding.

## Phase 4C2 + 4C2R1/R2: WK → shared native bridge (staged, NOT yet verified)

Edit-handover only; NOTHING in this section is claimed built, run or passed —
supervisor verification pending. Same authorship model (`zai/glm-5.3`, static
handover; supervisor runs all verification).

Scope: the REAL WKWebView document gains the shared native-bridge transport —
the web UI's `__keecoNativeBridge.request` reaches the SHARED
`createMobileNativeBridgeHost` dispatcher running inside the actual trusted
runtime, with every protocol rule owned by the shared modules.

- Facade (native-authored, document-start, main-frame-only, frozen
  `window.__keecoNativeBridge` with exactly `request`): appended after
  Capacitor's own scripts on the real content controller in
  `capacitorDidLoad`, before the first navigation. The envelope crosses as the
  JSON OBJECT itself under the single transport option `envelope` (4C2R1 — no
  string double-encoding, so the guard's widened route bound is coherent:
  serialized envelope plus fixed wrapper overhead, no escape amplification).
- Transport: pinned `Capacitor.nativePromise('KeeCoHost', 'request', …)` →
  sender-authenticated message guard (routes now `getHostStatus` + `request`
  only) → `KeeCoHostPlugin.request` (origin check, envelope-object validation,
  256 KiB bound, submission to the runtime's reserved
  `submitNativeBridgeEnvelope`) → the carrier's reserved entry
  `native.bridge`, intercepted BEFORE the shared host and dispatched through a
  whole-module reuse of the shared dispatcher. Ten real shared entries are
  forwarded (account, sessions, model settings/provider/model, agent catalog);
  `host.describe` stays a shared built-in; `host.events` has no handler and
  answers `operation_unavailable`; every refusal vocabulary/code is the shared
  module's own.
- Readiness honesty (4C2R1): `verified_mobile_runtime` is derived at dispatch
  from the ACTUAL facts — identity ready AND phase `.running` AND admission
  `active`; it is false while suspended, unready or expired, while
  `host.describe` itself stays served. The carrier preserves explicit `false`
  capability values (a suspended runtime's handshake reports false, not
  missing). Domain handlers are gated on live native admission.
- Deadline authority (4C2R1, corrected 4C2R2): the carrier captures the
  ABSOLUTE due date as the FIRST dispatch step — BEFORE JSON parsing, context
  fetch and capabilities construction, so that work is inside the budget —
  from the runtime's injected MONOTONIC clock via a narrowly scoped
  synchronous edge (`monotonic`), with NO wall-clock fallback (an absent or
  non-finite monotonic authority is a typed refusal); the handler refuses
  BEFORE the domain invoke when the budget is consumed (`remaining <= 0` or
  already delivered) — no fresh post-expiry budget. One bounded delivery
  ownership; honest cancel via the existing settlement machinery (synthetic
  completion through the engine's single `settled` funnel; the engine's
  settlement `resultJSON` is the dispatcher response envelope itself).
- Logging (4C2R1): the instance descriptor pins
  `loggingBehavior = InstanceLoggingBehavior.none` (upstream default `.debug`
  maps to loggingEnabled=isDebug, and the pinned `CapacitorBridge.toJs` prints
  result payload prefixes when enabled). No node_modules/shared config edit.
- No secrets facility exists and none is faked: `model.provider.save` WITH an
  apiKey fails through the shared entry's typed refusal; WITHOUT one it
  succeeds on the manual offline path. Run/chat execution remains `unsupported`
  everywhere; no execution claim is made anywhere in this phase.

Tests AUTHORED, NOT RUN (verification pending): a new
`KeeNativeBridgeIntegrationTests` (real WK document → real facade → real
dispatcher → real SQLite in owned fixtures; ROOT-LEVEL coordinated cleanup
registered at root creation and unlinking only when EVERY runtime ever bound
to the root recorded an actual `.closed` outcome with a released raw
database — `phase == .shutDown` alone never counts, a failed close retains
the root; each WK document lives in a revocable provider box withdrawn
BEFORE any runtime close, with no view instantiated during cleanup; the
session-reopen fixture reuses ONE container/root/keychain, revokes the first
WK box before the first owner's close, and compares the authoritative
account id; document-start proof via a test-only controller subclass
appending one main-frame document-start observer script AFTER the real
facade — the honest synchronous injection-order proof, no delegate swap and
no async didCommit race; suspended and EXPIRED-identity handshake honesty —
the expiry fixture follows the accepted runtime pattern (injected identity
clock advanced past the session TTL, real suspend/drain/resume
revalidation → `identity_absent`, identityReady false, admission suspended;
the earlier R1 keychain-write-failure fixture was wrong: the runtime only
GET-probes the Keychain and the identity lives in SQLite); refusals suite;
secret-absence; over-bound refusal; escape-heavy/multibyte near-bound
traversal), a conformance-level monotonic deadline proof (the EXISTING
manually-advanced `FakeMono`; the bridge-context provider advances the clock
once past the deadline so the budget consumed by post-capture dispatch work
refuses with `mobile_bridge_operation_failed`, ZERO additional SQL, and a
non-advancing CONTROL dispatch succeeds with SQL advancing; a protocol-level
counting edge decorator — the fixture edge class is final), assembly
assertions pinning `loggingBehavior == .none` and the assembled
`config.loggingEnabled == false`, and guard tests aligned to the object
transport. The `KeeCoHost.request` transport requires EXACTLY the single
option key `envelope` (object), and both the plugin and the guard serialize
with `.withoutEscapingSlashes` so the wrapper and envelope byte counts stay
canonical and comparable. The test file is registered in the pbxproj
manually.

Limitations / remaining scope: no native secrets facility (API keys stay
unsaveable on iOS); no run/chat execution; stream/cancel surfaces do not
exist and are not advertised; callback-ID hardening was deliberately left
secondary; product UI flows (login/session/model screens over the bridge) and
the remaining shared execution/navigation adoption are the next phases.

### Phase 4C2R6 — startup-diagnostic refinement (staged, NOT yet verified)

The R5 diagnostic test passed in 0.728 s while the normal Debug app still
showed a white blank document, so the diagnosis was refined TEST-ONLY (no
production/shared change, authored-not-run):

- The mount bar is no longer "any readable first content" (a transient
  loading/login render satisfied it). Both variants now await the ACTUAL
  shared-UI authenticated marker from `WorkspaceNavigation.tsx` — the
  authenticated-only Link `aria-label="个人中心"` carrying the text 我的 — plus
  a mounted #root and readable body text, and the marker must PERSIST across
  a short bounded re-poll window (4 throttled re-polls over ~2 s of run-loop
  spins; any observed disappearance resets the count). The unauthenticated
  `aria-label="登录 KeeCo"` marker is reported distinctly in the facts; the
  FIRST observed readable text is recorded separately from the final facts.
- Two variants: the WARMED CONTROL (startAndWait, then the actual controller
  navigation — the R5 shape) and ONE COLD-START variant reproducing
  production's asynchronous startup: `runtime.start` WITHOUT waiting, an
  IMMEDIATE `resumeFromBackground` (the SceneDelegate's first foreground),
  then the actual controller navigation at the pinned root path `/`; start
  completion is tracked bounded. No process singleton/global swap; the same
  revocable WK provider boxes and root-coordinated closed cleanup.
- The bounded diagnostic now also carries `engineReason`,
  `bootstrapErrorCode` and `lifecycleFailureCode` (fixed tokens exactly as
  `facts()` publishes them) and is ALWAYS attached via XCTAttachment
  (`.keepAlways`) — success included — so the actual content facts reach the
  supervisor's result bundle. The document URL contributes its public
  pathname always and its origin ONLY when it matches the pinned public
  origin (`KeeCoAllowedOrigins`); no query, userinfo, credentials or tokens.
  The direct `host.describe` bridge control leg is preserved in both
  variants. No expectation was weakened, and no product-startup acceptance
  is claimed: the blank-document problem remains OPEN pending supervisor
  verification.

## Phase 4C3A: native credential vault (staged, NOT yet verified)

Edit-handover only; NOTHING in this section is claimed built, run or passed —
supervisor verification pending. Same authorship model (`zai/glm-5.3`, static
handover; supervisor runs all verification). The vault is a STANDALONE slice:
it is NOT wired into the JSC runtime, the provider bridge, `host.describe`
capabilities or any UI — the optional secrets facility stays ABSENT and the
existing provider-save refusal tests remain authoritative until the next
wiring phase.

Scope: `KeeCredentialVault` (new `App/KeeCo/KeeCredentialVault.swift`) plus a
narrowly scoped add-if-absent primitive on `KeeKeychainStore` and eight new
typed error tokens in `KeeCoHostError`.

- Crypto: CryptoKit AES-256-GCM only. Master key 256-bit from the system
  CSPRNG (`SymmetricKey(size: .bits256)`); a FRESH 96-bit nonce per seal
  (`AES.GCM.Nonce()`); tag verification on every open. No custom crypto, no
  deterministic fallback, no logged plaintext/ciphertext/key.
- Plaintext bound: 16 KiB UTF-8 (covers the shared 4096-char apiKey);
  envelope whole-bound 24 KiB. Envelope is a strict, versioned JSON object
  with EXACT fields `v`/`k`/`n`/`c`/`t` (version, key identifier, nonce,
  ciphertext, tag) — opaque and persistable in SQLite later. The version and
  key identifier travel as GCM AAD, so metadata tampering fails the tag
  check even when the rebound key exists in the ring.
- Key authority: ONE Keychain item (`keeco.vault.keyring.v1`) in the
  host-owned namespace, AfterFirstUnlockThisDeviceOnly, holding a bounded
  validated versioned ring (≤16 keys, well under the store's 8 KiB item
  bound). Every ring entry's identifier is a deterministic SHA-256 prefix of
  its own key material (cryptographic metadata, NOT a business/entity id —
  no UUIDs anywhere), so a parsed ring is self-checking. Sealing always uses
  the newest key; older keys are retained for decryption; only EXPLICIT
  rotation replaces the item (atomically via the store's add-then-update
  `set`). Rotation at capacity is refused without touching the stored ring;
  failed rotation persistence leaves the old ring and old decryptability
  intact. No history rewrite, no deletion, no whole-product rotation policy
  is claimed.
- Enrollment safety: first key is add-if-absent then read-existing, so the
  first-key race converges on the same persisted ring and an existing master
  key is NEVER overwritten by a duplicate enrollment. Locked, unreadable or
  corrupt ring states are typed refusals — never auto-replaced. A missing
  keyring while OPENING an existing envelope is `vault_keyring_missing`, a
  typed refusal that never enrolls a new ring. `open` never returns nil:
  malformed/oversize (`vault_envelope_invalid`), unknown version
  (`vault_envelope_unsupported`), corrupt ring (`vault_keyring_invalid`),
  missing key (`vault_key_missing`) and tag failure
  (`vault_authentication_failed`) are distinct; keychain locked/unreadable
  statuses propagate unchanged from `KeeKeychainStore`.
- Concurrency: ONE process-wide lock serializes read/mutate/seal/open/rotate
  across ALL vault instances (single-process exclusive ownership is the
  boundary; no cross-process CAS is invented). Sealing has NO durable side
  effect after first enrollment — no per-credential Keychain items exist, so
  a later SQL rollback cannot orphan individual secrets.

Tests AUTHORED, NOT RUN (new `AppTests/KeeCredentialVaultTests.swift`, all
on the isolated fake backend except ONE explicitly-marked real-SecItem round
trip in a unique owned service with deletion of only its own item, skipping
on locked/entitled hosts): Unicode round trip with no-plaintext-substring
assertion; distinct nonce+ciphertext for the same plaintext; tamper
nonce/tag/ciphertext → `vault_authentication_failed`, and AAD tamper
rebinding onto an EXISTING rotated key also → tag failure; well-formed
unknown key id → `vault_key_missing`; unknown integer version →
`vault_envelope_unsupported`; malformed shapes (empty/non-JSON/non-object/
missing/extra fields/non-integer version/oversize envelope/oversize
ciphertext/wrong nonce length) → `vault_envelope_invalid`; plaintext bounds
including the multibyte UTF-8 byte boundary in both directions; ring
replacement → old envelope refuses as key-missing; missing ring during open
never regenerates; corrupt stored ring never overwritten and refuses both
seal and open; locked and `errSecNotAvailable` classified without any ring
mutation; first-enrollment race across two vault objects converging on one
ring and one key id; reopen over the same keychain state decrypts; explicit
rotation retains old decryptability and new seals use the new key visible to
other instances; failed rotation persistence preserves the old ring; bounded
capacity refusal without damage to old refs. Assertions never print
plaintext/ciphertext/key values. Existing tests and assertions are
untouched.

### Phase 4C3A-R1 — static repair before any build (staged, NOT yet verified)

Provisional static review findings corrected (still authored-not-run):

- `open` now pattern-matches `catch CryptoKitError.authenticationFailure`
  (enum-case pattern); the `isAuthenticationFailure` property does NOT exist
  in the installed CryptoKit interface and CryptoKitError's Equatable
  conformance is iOS 17.4+ — the floor is iOS 15.
- Strict versions in BOTH ring and envelope: a JSON Boolean is NOT the
  integer 1 (Foundation bridges CFBoolean into NSNumber where `as? Int`
  succeeds, which would have authenticated under the same AAD). A
  Boolean/string/non-integer version is `vault_envelope_invalid` /
  `vault_keyring_invalid`; only a different INTEGER version is the typed
  `vault_envelope_unsupported`. Regressions cover true/false/"1"/1.5 in
  envelopes and `true` in a stored ring.
- Canonical base64 round-trip validation for every envelope field and ring
  key: a value that decodes but does not re-encode to the EXACT same text
  (whitespace/padding variants) is refused, never silently normalized (a
  whitespace-wrapped nonce regression is included).
- The enrollment-race test is now a REAL concurrent race: four workers
  released simultaneously through a start semaphore BEFORE any of them can
  hold the process lock, safe locked result collection, bounded join; and a
  dedicated thread-safe injected backend simulates an EXTERNAL winner
  landing between the vault's initial absent read and its add — the first
  add returns duplicate, and the fixture proves the winner's persisted ring
  is used unchanged (no update/overwrite) and decrypts the loser's envelope.
- The real-SecItem test registers its idempotent own-item-only cleanup
  BEFORE the first possible write, ASSERTS keychain-delete and
  directory-removal failures (no `try?` ignoring), and keeps the owned
  directory as evidence when the delete fails. No pre-existing item is ever
  touched; preflight absence still gates everything.
- No value logging: dictionary/Data/equatable assertions that would print
  master-key bytes, ciphertext or nonce material on failure are boolean
  comparisons with fixed messages; key identifiers (metadata) may still be
  compared directly. The envelope codec test helpers never XCTUnwrap
  envelope-bearing values.
- The capacity test now seals one envelope under EVERY key version (before
  the first rotation AND after each of the 15 rotations), so the FIRST and
  LAST keys are both covered, then the 17th rotation refuses and every
  version's envelope still decrypts.

### Phase 4C3A-R2 — final static safety corrections (staged, NOT yet verified)

- Rotation now preserves existing AUTHORITY: `rotateMasterKey` loads the
  ring through the REQUIRED-ring path — a missing keyring is the typed
  `vault_keyring_missing` refusal with NO writes, so a lost ring can never
  be silently re-enrolled (which would orphan every existing envelope) and
  an old ciphertext can never trigger regeneration through rotate. ONLY
  `seal` may first-enroll. New regressions: rotation with no ring refuses
  and writes nothing; rotation after ring loss refuses and writes nothing.
- The real-SecItem fixture registers its cleanup IMMEDIATELY after the
  owned root creation — BEFORE any preflight or write — with a
  `mayDeleteKeyring` flag set to true ONLY after a confirmed ABSENT
  preflight and before the first write. Pre-existing items and locked/
  errored preflights skip without deleting anything (only the owned temp
  directory is removed); the post-write delete is idempotent; keychain
  delete and directory removal failures are asserted (no `try?`-ignored
  errors) and the root is kept as evidence exactly when the delete fails.
- The concurrent race test's bounded join now GUARDS: on timeout it fails
  and RETURNS before any unprotected backend read or new vault operation —
  no reading storage or opening envelopes while workers may still run. The
  comment no longer claims all workers were parked before release: the
  start gate enables concurrent execution but is not an arrival barrier.
- Removed the redundant `try` on the two non-throwing `envelopeObject`
  calls (warning hygiene only; no scope change).

### Supervisor verification — bridge connected, product startup still failing (2026-10-23)

- Authorship: all bridge implementation and regression tests were authored by Claude Code `zai/glm-5.3`; supervisor performed static review and execution after each completed handoff. R2/R3 compile failures are retained; R4 resolved concrete Swift import/static initializer issues.
- Strict carrier TypeScript passed; fresh prepare produced207 modules with no Node/pg/Cordis and1152 public UI files (`phase4c2r2-carrier-types.log`, `phase4c2r2-prepare.log`).
- R4 bridge/assembly/guard/ABI focused tests: **57/57 PASS,0skip**. Full native suite at R4: **194/194 PASS,0skip** (`phase4c2r4-focused-summary.json`, `phase4c2r4-full-summary.json`). Native pending/deadline/lifecycle behavior and actual WK session durability passed. Owned fixture directories were empty after the full suite.
- Normal Debug build/install/launch and relaunch succeeded mechanically, but both screenshots show a WHITE BLANK document (`phase4c2r4-debug-launch.png`, `phase4c2r4-debug-relaunch.png`). **Product startup is NOT accepted.** The app was terminated before read-only inspection; actual default account and shared catalog/session schema exist in the app-private SQLite database. No daily database was used.
- R5's one early mount test passed but was insufficient: initial loading content satisfied it. R6 replaces it with authenticated workspace marker persistence, in warmed and asynchronous cold-start variants. R6B compiled and ran: **0/2 PASS,2FAIL,0skip** (`phase4c2r6b-ui-summary.json`; diagnostic attachments in `phase4c2r6b-ui-attachments`). These are real unresolved regressions, not skipped tests and not part of the earlier194-pass count.
- Both variants initially show 加载中 then `#root` becomes empty; document readyState is complete, native phase running/admission active/identity ready, direct shared describe succeeds. Browser error is `TypeError: Beacons can only be sent over HTTP(S)` on `capacitor://localhost`. Shared `src/client/shared/telemetry/rum.ts` calls sendBeacon without guarding synchronous failure; its error-reporting path may mask an earlier React exception. **The complete white-screen root cause is not yet proven.** Shared owner has been asked through authorized coordination files for a narrow nonthrowing telemetry fix; no native telemetry clone or generic network bypass was added.
- Remaining: resolve actual UI startup, adopt reviewed mobile navigation, provide native authenticated credential sealing, shared execution/stream/cancel flows, device/signing and physical install acceptance. No complete chat, native credential save, physical install, release or performance claim.

### Supervisor verification — native credential vault primitive (2026-10-23)

Phase4C3A-R2 static handoff completed before execution. NativeTests SDK compilation succeeded. Focused `KeeCredentialVaultTests` **17/17 PASS** plus existing `KeeKeychainStoreTests` **13/13 PASS**, total **30/30 PASS,0skip**, including both real SecItem round trips on the owned iOS26.5 simulator. Evidence `.local/ios-goal/phase4c3a-r2-vault.log`, `.xcresult`, `-summary.json`; owned temporary fixture directories empty after completion (`phase4c3a-r2-cleanup.json`). No daily Keychain/database namespace was used.

Verified: actual CryptoKit authenticated roundtrip, mutation refusal, strict version/base64 checks, concurrent enrollment and duplicate-winner preservation, old/new ciphertext after explicit rotation, failed/missing/capacity rotation refusal, real Keychain persistence and cleanup. Key material is stored under OS Keychain protection and read into trusted native memory for CryptoKit; this is **not a claim of non-exportable Secure Enclave AES keys or physical-device data-protection qualification**. Existing warnings in unrelated tests and AppIntents extraction remain; no new vault compile errors.

This checkpoint provides a native primitive only. It remains unwired to JSC/shared provider persistence; API Key saves still refuse. Product startup's two known shared-UI failures remain open; the30-pass focused result is not a full-suite or full-application pass. No release/signing/physical install claim.

## Phase 4C3B: the vault wired into actual shared provider credentials (staged, NOT yet verified)

All implementation and tests authored-not-run; no build/test executed at authorship time.

### Wiring (explicit dependency ownership, no singletons, no flags)

- `KeeTrustedAbiEngine.init` accepts an OPTIONAL `nativeVault:
  KeeCredentialVault?` (default nil — the standalone conformance fixtures
  keep the facility absent exactly as before). `buildFacilities` publishes
  the `secrets` facility object ONLY when a vault was injected; the shared
  `initialize` (already validating `seal`/`open` as functions when present,
  per `trusted-abi.ts`) then binds `sealSecret`/`openSecret` on the shared
  side. No cloned catalog, resolver, identifiers or registry — the shared
  `TrustedFacilities.secrets` port and shared entries are used verbatim.
- `KeeTrustedRuntime.init` accepts the same optional `nativeVault` (default
  nil preserves the explicit-facility-absence fixtures) and hands it to the
  engine at adoption. Gate/admission/deadline/close/queue invariants are
  untouched.
- Production assembly lives in ONE narrow factory seam,
  `KeeCoAppHost.assembleRuntime(container:keychainStore:)`: ONE
  `KeeKeychainStore`, ONE `KeeCredentialVault` over that same store, both
  passed to the runtime. The production private init calls the factory with
  its defaults; no singleton swap, browser flag or fake facility.
- `nativeBridgeContextJSON` is unchanged: the shared bridge capabilities
  contract has no secrets entry, and none was invented.

### Native facility contract (private trusted JSC ONLY)

- `secrets.seal(plaintext)` / `secrets.open(ref)` are synchronous
  `@convention(block)` closures on the engine's owner queue. Strings ONLY —
  `isString` gate, never `toString()` on numbers/nulls/objects (a hostile
  `toString` getter must not run) — and the vault's bounds
  (`maxPlaintextBytes` 16 KiB / `maxEnvelopeBytes` 24 KiB, now internal
  constants) are enforced at the edge BEFORE any parsing or crypto work.
- Every failure is thrown into the realm as the fixed
  `keeco_secret_<seal|open>_failed: <KIND>: <detail>` message with ONLY
  static detail literals (no value ever crosses). KIND mapping is total and
  matches the shared adapter's classification in
  `trusted-session-entries.ts` `openSecretOrRefuse`:
  - CORRUPT (→ `secret_ciphertext_malformed`): `vault_envelope_invalid`,
    `vault_envelope_unsupported`, `vault_authentication_failed` (tag/tamper),
    `vault_plaintext_invalid`, `vault_keyring_invalid`,
    `vault_rotation_refused`;
  - INVALIDATED (→ `secret_key_locked`): `keychain_locked`,
    `vault_keyring_missing`, `vault_key_missing`;
  - UNAVAILABLE (→ `secret_key_unavailable`): `keychain_unreadable`,
    `keychain_unwritable`, `keychain_failed`, `cryptoUnavailable`, and any
    unmapped failure.
- `open` NEVER returns null: malformed/tag-failed/missing-keyring/locked
  cases are typed refusals (the vault's own fail-closed contract; a missing
  keyring during open is never a fresh enrollment). No empty-string or
  plaintext fallback exists anywhere in the path. The master key and all
  CryptoKit material stay native (no Secure Enclave claim); rotation remains
  a native-only API with no JS surface.
- New test-only probes follow the existing engine probe pattern:
  `probeSecretsPresent` and `probeSecretsCall(operation:argument:)` with a
  fixed crafted-argument enum (`text`, `integer`,
  `objectWithToStringGetter`, `padded`) — no new generic debug surface.

### Authored tests (NOT run)

In `KeeNativeBridgeIntegrationTests.swift` (fake keychain with the backend
exposed; WK documents still revocable-before-close; roots still
confirmed-close-gated):

- `testModelProviderSaveWithApiKeySealsThroughWiredNativeVault` — positive
  REAL WK document → shared bridge flow: provider.save WITH apiKey
  (`hasCredential: true`, `credentialStatus: "ok"`, `apiKeyPreview` absent,
  no plaintext anywhere), model.model.save, settings.save default,
  settings.get truthful masked status; exactly ONE keychain item (the
  permitted master-key enrollment) — no per-credential items — and the
  persisted ring carries no plaintext.
- `testSealedCredentialModelAndDefaultSurviveRuntimeReopenOnSameOwnerDatabaseAndKeychain`
  — same root+keychain reopen with a FRESH vault instance preserves the
  account id, provider id, the model's ENTITY id (distinct from the external
  modelId string) with its provider relation, the default-model preference,
  and actual decryptability (status stays "ok" through the re-read keyring).
- `testUnusableKeyAuthorityDegradesCredentialStatusToUnavailable` —
  withdrawn keyring and locked keychain (test-owned controlled state) each
  keep `hasCredential: true` and degrade to `credentialStatus:
  "unavailable"` per the ACTUAL shared resolver — never "missing", never an
  empty ref, never regeneration.
- `testOwnerDatabaseStoresOpaqueRefAndTamperedEnvelopeStaysHonest` —
  test-owned SQLite read ONLY after the runtime's confirmed close: the
  shared SQLite catalog stores the provider as ONE `model_catalog_entries`
  row whose record JSON carries ONLY the strict `{v,k,n,c,t}` envelope as
  `credentialRef` — no api-key plaintext anywhere; the test handle is
  ROOT-OWNED from the moment it opens (strong retention, close-first
  teardown before the root's coordinated unlink, unlink refused while it is
  open); a tampered tag reopened through a second runtime degrades to
  "unavailable" with `hasCredential` still true.
- `testProviderSavePostSealCatalogWriteFailureLeavesNoRowAndRecovers`
  (R2, truthful path) — recoverable post-seal WRITE failure: an injected
  owned SQLite edge refuses the catalog-entry INSERT exactly once AFTER the
  successful native seal (real mobile sequence: seal → coordinate —
  serialization only, no transaction — → conflict SELECT → ONE atomic
  INSERT via the driver's query path). By statement atomicity no
  provider/credential row comes to exist; the ONLY durable side effect is
  the single permitted master-key enrollment; the synchronized refusal
  counter is asserted == 1 after both the failed save and the successful
  retry (setup consumed nothing). No explicit BEGIN/ROLLBACK is claimed or
  fabricated — `coordinate` does not open one on this path.
- `testSecretsFacilityBoundaryRefusesNonStringAndOversizedValues` — engine
  probes: real roundtrip and the exact 16 KiB plaintext bound; integer and
  object-with-`toString`-getter arguments refused CORRUPT without the
  getter ever running; oversized seal/open refused before parse/crypto;
  malformed ref is the typed CORRUPT refusal (never null).
- `testProductionAssemblyWiresTheNativeVaultThroughTheFactorySeam` — the
  SAME `assembleRuntime` factory production uses, assembled over a test
  container and fake keychain, publishes the facility and completes the
  real bootstrap — no production container/Keychain boot in NativeTests.
- The existing refusal test is now explicitly labeled the UNWIRED fixture
  (deliberate nil vault) and additionally asserts `probeSecretsPresent` is
  false; its assertions are unchanged. No existing test was skipped or
  weakened.

### Phase 4C3B-R1 — static review corrections (staged, NOT yet verified)

- Engine teardown now releases the retained `secretsFacility` JSValue (with
  its seal/open blocks) on the owning queue, before the context drops —
  exactly like `cryptoFacility`; the wired-vault test asserts the
  native-only presence probe reports absence after a confirmed close.
- Root hygiene: `RootFixture` now owns EVERY extra test-owned SQLite handle
  from the moment it opens (strong retention — a deinit is not a confirmed
  close; registration before any query can fail and early-return) and
  refuses the root unlink while any handle is still open or failed to
  close; diagnostics are fixed and redacted, close failures are asserted,
  never `try?`-ignored, and the after-runtime-close ordering is unchanged.
- The 4C3B section's earlier `model_providers`/`credential_ref` column
  description was WRONG for this runtime: the shared SQLite catalog stores
  each provider as ONE `model_catalog_entries` row whose record JSON holds
  the sealed `credentialRef`. The test and this doc now state the actual
  shape (verified against `SqliteModelCatalogStore.writeEntry`).
- Public-response assertions now also cover the credential REF absence
  (`credentialRef` never appears in ProviderView wire shapes), and failure
  diagnostics never print a stored credential row or envelope/plaintext
  values.

### Phase 4C3B-R3 — corrections from the first real build evidence (authored, NOT run)

Supervisor evidence (`.local/ios-goal/phase4c3b-r2-focused.log` + xcresult):
the NativeTests build PASSED and the focused 38-test run executed 37 PASS /
1 FAIL / 0 skip. The single failure was
`testModelProviderSaveWithApiKeySealsThroughWiredNativeVault` (teardown
assertion): the adopted-engine SUCCESS close chain (`engine.close` success →
raw handle confirmed closed) called `completeCloseChain(.closed)` while merely
DROPPING the engine reference — an externally retained engine therefore kept
its live JSC context and `secretsFacility` after a confirmed close. Fix:
`finishRawReleaseAfterSharedClose` now awaits the engine's actual `teardown`
completion (owner-queue hop back) BEFORE `.closed`, dropping refs, and any
closed acknowledgement — on the success path ONLY (shared-failure and
raw-failure paths stay retained/retryable with NO teardown, so no retry
authority is discarded and no forced-success close exists). The failing test
and its strong retained-engine assertion are unchanged.

The same evidence's Main Thread Checker log showed `-[WKWebView URL]`
accessed on Capacitor's background bridge queue via
`KeeCoHostPlugin.isSenderOriginAdmitted → request`. Fix: both plugin entries
(`getHostStatus`, `request`) now hop once to the main queue asynchronously
through one production entry wrapper — no main-sync, no blocking semaphore —
with `dispatchPrecondition(.onQueue(.main))` at the WKWebView/bridge-URL
access site. Origin enforcement, fixed refusal codes, exact transport
shape/size checks, single resolve/reject completion, and the runtime owner
queue for heavy work are all unchanged; the call is retained by the hop until
handled. These fixes are authored only — the supervisor re-runs the focused
38 plus the full native regression (the two known shared-UI assertions stay
as-is).

### Limits (unchanged unless stated)

- Still NO shared execution/stream/cancel flows, no network/API call path,
  no device/signing, and the two known product-UI startup failures remain
  OPEN. The observed shared telemetry `sendBeacon` exception on
  `capacitor://` MAY mask an earlier React error — the complete
  blank-screen cause is NOT proven; a shared-owner fix has been requested
  and no shared source was touched here. No chat, save-UI, release or
  physical-install acceptance claim until supervisor verification.


### Phase 4C3B supervisor verification — 2026-10-23

The source author remained Claude Code `zai/glm-5.3`; supervisor reviewed the static handoffs and ran Xcode only after editing ended. The first focused run compiled but reported **37 passed / 1 failed / 0 skipped** (38 total): the retained-engine check proved normal runtime shutdown had not awaited JSC teardown. Main Thread Checker also reported the plugin reading `WKWebView.url` on the Capacitor bridge queue. R3 fixes the successful close path and routes both plugin entries asynchronously through main-queue origin validation; retryable close failure paths retain their handles.

After R3, the **full NativeTests suite ran 220 tests: 218 passed, 2 failed, 0 skipped**. Both failures are the unchanged warmed/cold actual-UI startup regressions; their runtime facts remain ready/active, direct shared bridge succeeds, React root becomes empty and the captured error is `Beacons can only be sent over HTTP(S)`. This telemetry exception may mask an earlier React failure; the complete blank-screen cause remains unproven. The suite is **not green**, and product startup is **not accepted**.

All new credential integration cases passed: real WK provider/model/default configuration, same-owner account/provider/model/default persistence across reopen, Keychain absence/lock degradation, stored ciphertext inspection and tag tamper refusal, post-seal atomic SQL write failure followed by recovery, bounded/type-checked private JSC facility, and the production assembly factory. Existing native lifecycle/failure/retry/ordering cases passed. No Main Thread Checker report appeared in the R3 full log (the checker remains enabled). Isolated test directory count after completion was zero. The native credential slice is qualified on the owned simulator; this does not qualify the actual settings UI, model execution, physical installation or the full app.

Evidence under `.local/ios-goal/`: `phase4c3b-r2-focused.log/.xcresult/-summary.json` retains the first failure; `phase4c3b-r3-full.log/.xcresult/-summary.json` records the full result; `phase4c3b-r3-cleanup.json` records fixture cleanup. Model streaming/execution and mobile UI integration still require reviewed shared-owner changes; no native business fork was introduced.

Normal **Debug simulator build succeeded** after the full suite. The fresh Debug app installed and launched on the task-owned simulator; a screenshot taken after a 10-second startup interval still shows a blank white content area. The app was terminated after capture. Evidence: `phase4c3b-r3-debug-build.log` and `phase4c3b-r3-debug-launch.png`. Build/install/launch mechanics pass; usable product startup does not.


## 2026-10-23 physical iPhone setup and startup blocker

- Device: iPhone 15 Plus, iOS 26.5.2 (23F84). USB pairing, Developer Mode, and developer disk-image services confirmed by CoreDevice. Wireless installation has not been verified.
- User approved Personal Team automatic signing and completed the on-device developer trust step. Xcode created a valid Apple Development identity and a profile containing the connected device. Profile expiry: 2026-10-30 12:13:15 UTC. `codesign --verify --deep --strict` passed. No credentials/private keys are included in this report or source.
- Signed Debug build, `devicectl device install app`, and subsequent process launch succeeded. User explicitly reported a white screen or persistent loading; therefore visible startup and product acceptance **failed**, despite successful installation. Evidence: `.local/ios-goal/iphone15plus-signing-build.log`, `iphone15plus-install.json`, `iphone15plus-launch.json`. No fixture business data was written to the user's phone.
- Reviewed shared telemetry fix `7e617dbcc6065f1ff5283927ade4a05e8c2eac48` adopted as `df2d488a`. Fresh prepare succeeded; seven shared telemetry tests passed. The two isolated real WK authenticated startup regressions still failed. The beacon exception is gone, but root/body remain empty after initial loading; native runtime and same-document bridge are healthy. This is not proof of a complete root cause. The new bundle has not replaced the phone installation while startup remains failing.
- Source investigation resumed with Claude Code `zai/glm-5.3`, session `83b9f1fe-49ee-470c-a247-8953863acf9e`. No build/test runs during authoring.
- iPad now has an independent required acceptance matrix: simulator and physical-device results, compact/medium/wide windows, rotation/window resizing, keyboard/pointer, file/share presentation and state restoration. Existing device-family declaration is not iPad acceptance. Updated goal/handoff/navigation documents were copied from the main workspace without replacing native implementation. Android tablets and HarmonyOS assessment belong to the shared/Android owner; iOS remains iPhone/iPad.


### Confirmed original white-screen failure

Claude `zai/glm-5.3` authored iOS test-only React root-error observation, with a supervisor-caught Swift scope reference repaired before compilation. R3 observer contract passed; warmed/cold authenticated startup continued to fail. R4 captured the original throw stack: `WebSocket@[native code]` → bundled `basic-D1whYBEF.js:1:68764`, mapped to `useLoginDevicePresence` → `new WebSocket(url)`. The authenticated `AuthProvider` enables the web login-device presence hook because the native `/me` projection lacks the corresponding unavailable-feature marker; the hook attempts a WebSocket against an unsupported custom scheme. React's custom root callback reports through RUM and unmounts the tree, so normal page-level collectors saw no original exception after telemetry was fixed.

Evidence: `.local/ios-goal/phase4d-r3-startup.xcresult` (observer1PASS, actualstartup2FAIL), `phase4d-r4-startup.xcresult` (targeted warmed startup FAIL, original throw stack confirmed). The observer forwards the original callback, arguments, receiver and thrown outcome; it is diagnostic interception, not production behavior or product acceptance. No production/shared assets were altered by diagnostic code. Shared owner receives exact source/contract fix request in `ios-shared-requests.md`; no iOS-specific replacement of shared auth/presence. The phone still contains the prior signed Debug package and remains visibly failing.

## 2026-10-23：真机占位图标修复与 presence 修复采用

- 用户报告 iPhone 上 KeeCo 图标为空白。确认 `AppIcon.appiconset/Contents.json` 的 universal iOS 1024 条目缺少 filename，目录没有图像文件；工程已配置 AppIcon 资源编译。
- Claude Code `zai/glm-5.3` 会话 `627d0318-21da-4873-912e-b21e90e2809e` 仅将 `public/keeco.png` 原样复制为 `KeeCo-AppIcon-1024.png`，并补充 filename；`cmp` 确认字节一致。没有修改签名、工程、业务代码或共享品牌资源。日志 `.local/ios-goal/phase4e-icon-output.jsonl` 确认模型与成功退出、无 permission denial。
- 此次复用既有带透明圆角的品牌原图用于开发安装；未进行 App Store 图标提交验证，未声明独立深色／着色图标。
- 采用共享 presence 修复 `bd611fb36ed680c037ffa76895b647364d7c61e5`，本地提交 `b650cd85`。最新源码 prepare 成功，34 项共享 presence／既有 native transport 测试通过。
- iOS 实际 WK 暖／冷启动测试仍为 0/2 通过：与此前不同，均已出现 authenticatedMarker、rootChildren=1，原始异常捕获为零、直接 host.describe 成功；但 `body.innerText` 长度为零，未满足既有可见性判据。不得把该结果标记通过或只删断言。证据 `.local/ios-goal/phase4e-startup.xcresult` / `.log`，后续需核对测试窗口挂载及真实可见性。
- 正常 Debug 模拟器构建、安装、启动成功，截图 `phase4e-simulator-launch.png` 确认实际主界面已显示，仍存在顶部安全区及桌面侧栏的手机适配问题；此截图不替代冷／暖测试或完整产品验收。
- 模拟器主屏截图 `phase4e-simulator-home.png` 显示本次正常应用为 KeeCo 蓝紫图标。旁边另有历史测试宿主占位图标，不能将二者混淆；未删除其他 bundle。
- 真机 Debug 构建成功，codesign 严格验证成功，包内 CFBundleIcons / AppIcon60x60 及 iPad 图标元数据存在。已在原 iPhone 15 Plus 覆盖安装并启动同一 `ac.cn.tlaic.keeco`，未卸载或重置业务数据。证据：`phase4e-iphone-build.log`、`phase4e-iphone-install.json`、`phase4e-iphone-launch.json`。
- 用户已明确确认「图标正常，主界面已显示」，本次 iPhone 图标及主界面可见性验收通过；冷／暖自动化判据仍有上述失败，不覆盖或隐去。iPad、完整聊天、移动导航及整体目标仍未完成。

## 2026-10-23：手机导航、安全区与键盘避让更新

- 采用共享手机导航提交 `a63975ca41c098f570ea589417b43467a426ece0` 为本地 `ad9e90cb`：会话／应用／我的底部导航、紧凑会话布局及共享桥接 1.4 可选 IME 事件。设计文档冲突保留较新的 iOS/iPad 要求；未单独改写共享业务界面。
- Claude Code `zai/glm-5.3` 完成原生实现；监督者审阅、执行构建与验收，无编写期间并行构建。生产 Scene 根控制器使用 `KeeCoViewportController` 容纳原有单个 hardened bridge；顶部／左右约束到 safe area，底部到 keyboardLayoutGuide，关闭 WebView 自动重复 inset。
- 初次正常模拟器验收发现：旋转后浏览器高度启发式失去键盘基准，底部导航压住输入框。原生容器现在读取实际 docked keyboard guide 几何，向共享界面发布严格布尔 `ime.visibility`。订阅时通过既有受保护 getHostStatus 补发当前状态；未知状态不伪造 false。快照仅发给订阅者，隔离同步异常和 listener 抛错，保留取消订阅及过期快照保护。未增加通用脚本执行、网络、任务流、取消或原生返回能力。
- 共享 UI／导航／输入／presence／transport 测试 **177/177，14 文件通过**。新增原生测试首轮因四处缺少 timeout 参数编译失败，GLM 修复后，真实 WK 事件推送／快照／不可变 facade、assembly、origin guard、scene lifecycle 的聚焦测试 **23/23 通过，0 跳过**。日志及结果：`.local/ios-goal/phase4f-shared-tests.log`、`phase4f-native-r2.log/.xcresult/-summary.json`。
- 正常 Debug 模拟器构建、安装、启动成功。人工通过模拟器真实 UI 检查：竖屏顶部避开时间与灵动岛；底部三入口出现；软件键盘弹出后导航隐藏且输入框可见；输入未发送草稿 Test 并旋转横屏，草稿仍在且键盘／导航不遮挡输入框；离开输入后导航恢复，回到正向竖屏正常。未发送测试消息，草稿已清空。截图：`phase4f-portrait.png`、`phase4f-portrait-ime.png`、`phase4f-landscape-ime.png`、`phase4f-landscape-dismissed.png`。
- iPhone 15 Plus / iOS 26.5.2 签名 Debug 构建成功，codesign 严格验证通过，沿用用户授权的 Personal Team 和既有 bundle 覆盖安装、启动成功。未卸载、重置或写入真机测试业务实体。证据：`phase4f-iphone-build.log`、`phase4f-iphone-install.json`、`phase4f-iphone-launch.json`。本次真机安全区、三入口、键盘及旋转的用户验收 **等待反馈**，不能由安装成功推断通过。
- 验收范围：此次未运行完整原生套件，既有两项暖／冷 UI 自动化的可见性断言失败仍保留；其测试控制器未挂实际 UIWindow，后续须修复真实可见性夹具并复测，不能删除断言或将本轮聚焦通过表述为全套通过。未独立验收 iPad、浮动键盘、完整聊天、全部弹窗及所有业务功能。

## 2026-10-23：真实窗口启动回归修复

- 在等待共享手机布局提交期间，Claude Code `zai/glm-5.3` 仅修改 `KeeNativeBridgeIntegrationTests.swift`：两项启动测试显式选择真实 UIWindow，根控制器使用生产 `KeeCoViewportController`，保留原隔离 runtime、非持久 WebView 和诊断观察器。撤销桥接提供者、停止文档、隐藏并释放自有窗口均先于 runtime 关闭与测试目录清理；其他夹具默认不挂窗口。
- 紧凑导航的“我的”按钮也会对未登录用户显示，因此不再以按钮存在冒充认证证明。测试等待真实可见页面与入口，点击现有账号按钮，要求账号面板实际呈现、条目可见且没有登录操作，并持续观察；保留相同文档的 host.describe 独立控制和非零窗口／WebView／文档几何断言。未注入认证、替换 UI 或删除可见性要求。
- 首次编译发现两个带显式参数的尾随闭包调用顺序错误，GLM 修复后暖／冷两项 **2/2 通过**。随后完整原生套件 **223 项：221 通过、0 失败、2 跳过**。两项既有 SecItem 真实钥匙串测试因当前未签名测试宿主返回 keychain_failed 而跳过，不能算通过；此轮没有修改这些测试或签名配置。原始暖／冷可见性失败至此有真实窗口下的通过证据。
- 证据：`.local/ios-goal/phase4g-visible-startup-r2.log/.xcresult/-summary.json`、`phase4g-native-full.log/.xcresult/-summary.json`。该轮仍基于此前已采用的共享界面，后续手机布局提交必须重新打包并做针对性回归与真机安装；不代表新布局已交付或 iPad 已验收。

## 2026-10-24：紧凑手机布局采用与 iPhone 更新

- 用户授权共享 UI 所有者实施并交付。采用 `9dd41becd2be942e652ac09fe02f6effa86d9a5c` 为本地 `bc3df2b0`：紧凑首页顶栏、保留原三项内容的紧凑卡片、手机短占位提示、账号分组，以及共享输入框在字号／宽度改变时重算高度并支持最多三行。应用与测试源码仍由原 Claude Code `zai/glm-5.3` 编写，iOS 没有复制共享业务界面。个人签名工程文件保持本地未提交状态。
- 共享所有者在接受基线上的独立布局副本完成类型检查、浏览器大小字号／横竖屏／搜索焦点／抽屉／草稿检查。测试结果为 **239 通过、2 失败**；两项旧菜单失败已在接受基线独立重现，不能称整组全绿。没有采用未完成的 Android 密钥、执行、网络或企业聊天代码。
- iOS prepare 成功（1152 Web 文件、207 carrier 模块）；实际 WK 暖／冷启动 **2/2 通过、0 跳过**，证据 `phase4g-layout-startup-r2.xcresult/-summary.json`。前一次命令误用了不存在的测试 target，未运行测试并以70退出；随后使用实际 AppTests target 重跑，未删除失败日志。
- 正常 Debug 模拟器发现新增48px顶栏在横屏软件键盘下挤住发送按钮下缘，因此暂缓真机安装并回传共享所有者。对照旧版截图确认回归，随后采用单文件 CSS 修复 `0aa70aad` 为本地 `03f99621`：沿用既有低高度触摸条件（max-height320px），暂时收起首页非输入顶栏，恢复高度后返回；输入区内项目选择器保留，没有另加原生键盘补偿。
- 最终源码重新 prepare／正常 Debug 构建／模拟器安装启动均成功。实际软件键盘+横屏复验：输入框与发送按钮完整可见，未发送 Test 草稿保留，项目入口可见；收起键盘并离开输入后，顶部和底部导航恢复。短提示及竖屏安全区可见性通过。截图：`phase4g-layout-portrait.png`、`phase4g-layout-portrait-ime.png`、回归原图 `phase4g-layout-landscape-ime.png`、修复后 `phase4g-layout-r2-landscape-ime.png`、`phase4g-layout-r2-dismissed.png`。截图为实际模拟器；simctl横屏图像保留设备原始方向。
- 最终 iPhone 15 Plus / iOS26.5.2 签名 Debug 构建、codesign严格验证、覆盖安装和启动均成功，沿用既有 bundle `ac.cn.tlaic.keeco` 与用户授权团队。证据 `.local/ios-goal/phase4g-layout-iphone-build.log`、`phase4g-layout-iphone-signature.log`、`phase4g-layout-iphone-install.json`、`phase4g-layout-iphone-launch.json`。未卸载或重置手机业务数据。用户于2026-10-24明确确认「三项都正常」：顶部避开灵动岛、打开键盘并横屏后输入框与发送按钮完整可见、收起键盘后导航恢复。**本轮三项 iPhone 真机布局验收通过**；不扩大为全部业务功能验收。
- 清理：模拟器 Test 草稿已清空，未发送测试消息；自有模拟器已关闭，测试目录 `keeco-ios-tests-*` 剩余0。未操作日常数据库或切换本地服务。此次未独立验收 iPad、全部弹窗、完整聊天或实际模型执行；共享浏览器与原生模拟器证据不冒充真机用户验收。

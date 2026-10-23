# KeeCo iOS host (Capacitor 8.5.3 via SPM)

First native slice of the iOS app, owned by the iOS task. Shared web UI,
shared TS core, shared Capacitor config and root dependencies belong to the
shared owner (Android task) — nothing here may fork them.

## What this is

A real Capacitor-conventioned Xcode project (`App/App.xcodeproj`) whose
Capacitor dependency is integrated through SPM exactly: the local wrapper
package `App/CapApp-SPM` pins `capacitor-swift-pm` to EXACTLY 8.5.3
(verified as tag 4c7f346d16196e21fbe23d4a7a6fc7af62af6742; the shared root
dependency pins are published and adopted in this tree). Referenced by the
project via `XCLocalSwiftPackageReference` plus product dependencies on the
App and AppTests targets. The deployment floor is iOS 15.0 and the Info
plist is `App/App/AppInfo.plist`. `App/App.xcodeproj` is the only entry
(there are no CocoaPods artifacts).

App entry: the supported scene-based shape from the pinned template —
`AppDelegate` is a plain `UIResponder` application delegate (`@main`, in
`App/App/App.swift`) that hands scene connections a `SceneDelegate`
configuration and bootstraps the process host asynchronously; `SceneDelegate`
owns the window, installs the hardened `KeeCoBridgeViewController` as its
root, and receives the REAL lifecycle transitions: with a scene manifest
declared, UIKit delivers background/foreground through
`sceneDidEnterBackground(_:)`/`sceneWillEnterForeground(_:)` there — the
application-level equivalents are never called and are deliberately absent
from `AppDelegate`. `applicationWillTerminate` is kept only as a documented
BEST-EFFORT close (iOS may kill the process without ever calling it;
nothing depends on it).

KeeCo-owned Swift sources:

- `App/KeeCo/KeeCoBridgeViewController.swift` — the bridge view controller,
  with all policy installed through the REAL upstream hooks and ordered
  BEFORE the first navigation: `instanceDescriptor()` pins the descriptor
  UNCONDITIONALLY (computed `Bundle.main`+`public` app location — never
  `super`'s possibly live-update-restored one, even when the folder is
  missing; no `server.url` override; fixed `capacitor://localhost` origin),
  `webViewConfiguration(for:)` + `webView(with:)` own the local scheme via
  a pristine/scratch split (phase 4B2): WebKit's registered-handler map on
  one `WKWebViewConfiguration` cannot be replaced —
  `setURLSchemeHandler(nil, forURLScheme:)` does NOT deregister and a
  second registration for the same scheme throws (observed on the
  simulator in the 4B1 assembly run). The earlier hook retains `super`'s
  fully configured object and hands upstream an independent scratch
  configuration (shared preference/data-store instances copied); upstream's
  asset-handler registration and content controller land on the scratch,
  which never backs a WKWebView. `webView(with:)` builds the REAL WKWebView
  on the pristine object — transferring the EXACT upstream
  `WKUserContentController` and data store — where
  `KeePublicAssetSchemeHandler` is the FIRST local-scheme registration
  (deny-by-default when the public folder is absent; unexpected hook order
  fails closed to a fresh, equally guarded configuration), and
  `capacitorDidLoad()` installs the navigation/UI delegate proxies and the
  sender-authenticated `bridge` message guard with FAIL-CLOSED wiring (a
  failed bridge cast leaves a deny-all handler, never an unrestricted
  upstream one).
- `App/KeeCo/KeePublicAssetSchemeHandler.swift` — the immutable public
  asset scheme handler: GET/HEAD only, only the bundled public tree (root
  itself anchored and symlink-checked per request), per-component symlink
  refusal INCLUDING the SPA fallback document, traversal /
  encoded-separator / reserved-route refusal, SPA fallback only for
  route-like paths, honest 404 for missing assets, off-main-thread disk
  reads, main-thread WKURLSchemeTask delivery, and exactly-once
  cancellation whose per-task state lives on the task object (atomic
  associated objects; no ObjectIdentifier sets). MIME resolution reuses
  upstream's `WebViewAssetHandler` table — which the pinned swiftinterface
  marks `@MainActor` — so the shared resolver is created and consulted on
  the main actor only (correct isolation, not suppressed diagnostics).
- `App/KeeCo/KeeBridgeMessageGuard.swift` — sender authentication for the
  `bridge` message handler: exact web-view identity, main frame only, real
  `WKFrameInfo.securityOrigin` + frame request URL checks against the
  pinned origin, exact carrier shape + non-empty IDs + whole-envelope byte
  bound, and explicit plugin/method routing. Capacitor/Cordova/`js.error`
  carriers, unknown types, malformed and oversize envelopes are dropped.
  The guard authenticates the POSTING FRAME, not script provenance: it does
  not defend against hostile SAME-ORIGIN script (same-origin page code can
  always act through the parent) — the routed status-only surface is the
  containment for that case.
- `App/KeeCo/KeeNavigationPolicy.swift` — the navigation policy (foreign
  top-level AND subframe navigation refused; userinfo and ANY explicit
  port — 80/443 included — rejected centrally for the portless pinned
  origin) plus the two delegate proxies: `KeeNavigationDelegateProxy`
  composes in front of Capacitor's delegate (allowed decisions still
  forward to it), `KeeUIDelegateProxy` denies new windows, media capture
  and motion permissions, and serves plain JS panels (never upstream's
  CapacitorCookies/CapacitorHttp prompt backchannel: the bundled
  native-bridge.js's synchronous startup probes
  `{"type":"CapacitorCookies.isEnabled"}` / `{"type":"CapacitorHttp"}` are
  answered with a fixed 'false' immediately — no dialog, no native data —
  and cookie get/set prompts are refused; when no presenter/window
  exists, ordinary panels complete immediately with a cancellation result
  instead of abandoning the callback and stalling JavaScript). All other
  delegate behavior forwards untouched.
- `App/KeeCo/KeeCoHostPlugin.swift` — the ONLY web-facing native surface: a
  versioned `getHostStatus` status call (defense-in-depth sender check; the
  message guard is the real frame/origin gate) and an `admissionChanged`
  event. Conforms to `CAPBridgedPlugin` (upstream `registerPluginInstance`
  refuses instances without it) with `jsName`/`pluginMethods` exactly
  matching the guard's routes. Availability facts are PROBE results. No
  SQL, secrets, paths, eval or network proxy reach the web layer,
  structurally. Beyond the status call, the finite shared session/model
  bridge operations run through the trusted runtime (session
  list/create/history, model settings/provider/model saves via the shared
  entries; provider credentials sealed by the native vault) — still not a
  standalone app: Run/chat execution honestly reports `unsupported`, the
  two product-UI startup failures remain open, and physical-device
  qualification is pending.
- `App/KeeCo/KeeTrustedRuntime.swift` — the single owner of the trusted
  native edges and (phase 4C1) the ACTUAL shared trusted engine, fully
  asynchronous: async start with completion (starts while starting CHAIN,
  bounded, never completed early; the runtime is retained until startup
  completes so completions cannot be abandoned) that adopts the packaged
  `keeco-trusted-carrier` artifact through `KeeTrustedAbiEngine` on the
  SAME single owner queue, awaits the shared `initialize` and
  `account.bootstrap`, re-checking terminal intent at every async hop, and
  publishes identity READY only from a real successful sanitized account
  view (a missing bundle / adoption refusal / initialize or bootstrap
  failure leaves an explicit not-ready reason — no fabricated account,
  session or role); nonblocking lock-guarded facts snapshot with the live
  phase overlaid, fail-closed container (NO temporary-directory fallback),
  synchronously-terminal shutdown from ANY phase (no startup can supersede
  or reopen after it, partial opens tear themselves down), PER-CALL
  idempotent teardown blocks — every shutdown completion carries an
  EXPLICIT outcome and fires only after its own teardown really closed the
  ACTUAL shared engine AND the raw SQLite handle (a failed close keeps the
  handles retained and retryable, reporting `.closeFailed(code)`, never a
  closed claim), with the ordering relative to admitted-request
  completions stated and tested both ways — pending completions bounded
  until ACTUAL delivery (the bound caps in-flight work, not total
  completions — documented), request-cancellation tokens distinct from
  stop-confirms, deadline-bounded background drain that awaits the ACTUAL
  shared suspend + drain with a monotonic bound (`.expired` claims no
  stop; a shared failure reports `.failed(code)`), foreground reopening
  admission only after the ACTUAL shared resume succeeds (a failed resume
  stays closed and retryable; a foreground while startup is pending never
  issues an invalid shared resume), and deterministic repeated
  start/shutdown. The keychain edge, the SQLite edge factory and the
  engine clock are INJECTED so every test harness probes its own
  fake/uniquely-owned service over owned fixtures, never production
  storage.
- `App/KeeCo/KeeTrustedAbiEngine.swift` — the ACTUAL shared trusted-ABI
  adapter (phase 4A, TRUSTED-ABI.md; the PRODUCTION engine since 4C1): it
  evaluates the generated carrier artifact (see the prepare step below) in
  JavaScriptCore and reuses the shared reference host wholesale — no
  copied validator, lifecycle or domain logic. Everything JS runs on ONE
  serial queue (its own by default, or an INJECTED owner queue with
  per-instance `DispatchSpecificKey` identity so on-queue adoption never
  deadlocks a same-queue sync) with real microtask delivery (no spin, no
  blocking), native timers on their own queue drive the shared deadline
  contract, and the facilities are the shared ABI 1 set only: exclusive
  SQLite (`{read,rows,changes}`, throwing close), CryptoKit SHA-256 +
  SecRandom CSPRNG over the shared WHATWG encoder, and an injectable
  epoch clock. Admission is bounded on the CALLER thread before dispatch
  (invoke call records and lifecycle slot reservations, 64 each, released
  exactly once on every terminal path); deadlines are monotonic absolute
  due dates captured at public submission, so native queue waiting
  consumes the budget (an expired queued call refuses without any JS/SQL;
  the REMAINING budget — never a fresh one — crosses to the shared host;
  the native lifecycle deadline, 120s default and injectable as a bounded
  test seam, counts queue time and never claims closed/stopped);
  cancellation by the returned native token is arbitrated atomically under
  the admission lock — a still-queued call skips submission entirely
  (zero JS/SQL), a running call suppresses delivery honestly
  (`trusted_cancelled`, outcome unknown), and a settlement that already
  computed reports `already_settled` and keeps its original outcome (no
  stale suppression marks can exist). Qualified by
  `AppTests/KeeTrustedAbiConformanceTests.swift`.
- `App/KeeCo/KeeTrustedEngine.swift` — the RETIRED phase-3 candidate
  engine. It is NO LONGER in the production path (the runtime runs the
  actual shared trusted engine above); the file remains only for the
  macOS `HostChecks` verification runner and its dedicated unit tests,
  which exercise the candidate ABI directly as non-production scope. It
  must never be reintroduced as a production fallback.
- `App/KeeCo/KeeAdmissionControl.swift` — the admission state machine
  (active/suspended/shutdown) with committed-state/callback capture under
  the lock and notifications serialized in commit order.
- `App/KeeCo/KeeSqliteDatabase.swift`, `KeeKeychainStore.swift`,
  `KeePrivateFileStore.swift` — the shared binding edges (see the review
  doc for their verified behavior: the supervisor's final simulator suite
  passed 125/125, including real SecItem; the macOS host runner passed
  131/131 with one macOS-only real-SecItem environment skip).
- `AppTests/` — XCTest sources: the binding contracts, the engine ABI and
  honesty, admission (including the race regression), the async runtime
  lifecycle (fail-closed startup, chained starts, concurrent
  start/shutdown races, per-call shutdown teardown ordering both ways,
  bounded pending, cancel vs stop-confirm, deadline-drain outcomes,
  repeated cycles — all against an injected fake keychain), the scene
  lifecycle wiring (the delegate implements exactly the real UISceneDelegate
  callbacks and forwards through the injected seam), asset-route
  confinement through a REAL WKWebView (including root/fallback symlink
  refusal and ported-origin refusal), and the message guard's
  frame/origin/shape checks through a REAL WKWebView with genuine child
  documents that post DIRECTLY from their own context (the old
  `parent.webkit` srcdoc fixture, whose attribution is the parent window,
  is gone), the honest same-origin parent-mediated behavior pin, and the
  plugin-export/routing pin.

## The NativeTests build configuration (test harness, not product)

Simulator XCTest runs use a third build configuration, `NativeTests`
(derived from Debug; see `project.pbxproj`), selected by the App scheme's
TestAction. Its ONLY difference is the compile-time
`KEECO_NATIVE_TEST_HOST` flag on the App and AppTests targets: in that one
configuration the app boots an EMPTY native view controller and skips
`KeeCoAppHost.bootstrap()`. Why this exists: the production app deliberately
fails VISIBLY at web-view load (upstream `fatalLoadError`) until the shared
web UI ships, so hosting tests inside a normally-configured app would kill
the test process before any test runs. Alternatives considered: a separate
lightweight host-app target (more project surgery and settings drift) and
host-less logic tests (cannot `@testable import` an app module without a
host) — the build-configuration route keeps one App target, keeps the
`@testable` link, and adds no runtime surface. Neither normal Debug nor
Release contains the flag; there is NO runtime preference, URL or
environment toggle in any shipped configuration, and no fake product UI or
fake bridge exists anywhere.

What simulator XCTest in this configuration proves — and does NOT: it
exercises the real linked App module's native logic (runtime, bindings,
policy, real WKWebView fixtures with explicit temporary containers and
injected fake keychains), but it deliberately EXCLUDES production app
startup and the real bootstrap. (Since phase 4B1 the assembly of the REAL
controller over the packaged UI IS tested here — see
`KeeCapacitorAssemblyTests`; an actual normal Debug/Release product launch
remains a separate supervisor step.) The configuration test in
`KeeSceneLifecycleTests` fails loudly if tests are ever run in a production
configuration instead.

## Not wired (honest status)

- The shared web UI is now PACKAGED (phase 4B1): `App/prepare.mjs` builds
  the shared UI and copies `dist-ui` verbatim into the bundle's `public/`
  folder (folder reference), and the shared `capacitor.config.json` ships
  as a validated root resource. Assembly tests
  (`KeeCapacitorAssemblyTests`) pin the shipping shape and the REAL
  controller's pinned origin + guards-before-first-navigation. What is
  still NOT claimed: an actual normal-Debug product launch, or any UI
  business behavior — the shared UI's HTTP auth paths have no server (an
  honest gap: no fake auth, no proxy).
- The production trusted runtime now runs the ACTUAL shared trusted engine
  over the packaged `keeco-trusted-carrier.js` artifact (phase 4C1; the
  candidate `keeco-trusted-core` name and engine are retired from
  production). Local identity — the default account bootstrap/current view
  — is published ready ONLY from a real successful sanitized account view,
  and the finite shared session/model-catalog bridge operations (list,
  create, history, settings, provider/model saves with credentials sealed
  through the native vault) run over the same engine. Run/chat execution
  and every backend business capability honestly report `unsupported`: no
  run, chat, approval or server-backed capability runs on device, and no
  HTTP backend exists. Foreground
  reopening is gated on the ACTUAL shared resume; the background drain's
  `.expired` outcome explicitly does NOT claim durable-state
  revalidation. Phase 4C1R2 factual scope: the suspend+drain chain stays
  busy until the ACTUAL drain settles (`.suspended` is a post-condition,
  a real drain failure is reported to every later background caller), the
  resume chain stays busy through the real post-resume `account.current`
  revalidation, latest-intent reopening is linearized against concurrent
  background/terminal admission closes (conditional transition under the
  admission lock), public invoke deadlines are range-validated before
  queueing and captured as absolute monotonic deadlines, and the close
  chain distinguishes explicit shutdown retries from internal joins with
  failure facts derived from the ACTUAL raw handles. Phase 4C2/4C2R1
  (authored, verification pending): the WK document now has the shared
  native-bridge transport — a native-authored, document-start, main-frame-only
  frozen `window.__keecoNativeBridge` facade whose `request` forwards the
  shared-protocol envelope (as a JSON OBJECT under the single transport
  option `envelope`) through the pinned `Capacitor.nativePromise` delivery,
  the sender-authenticated guard, and the `KeeCoHost.request` plugin route to
  the trusted runtime's reserved bridge submission, where the carrier
  dispatches through the SHARED `createMobileNativeBridgeHost` dispatcher
  (whole-module reuse — every bound, validation and refusal code is the
  shared module's own). `host.describe` capability `verified_mobile_runtime`
  is derived from the ACTUAL identity/phase/admission facts (false while
  suspended or unready, describe still served); domain handlers are gated on
  live native admission; the dispatch deadline uses the injected MONOTONIC
  clock via a narrow synchronous edge and refuses before any domain invoke
  once the budget is consumed. The optional native `secrets` facility is
  wired as of phase 4C3B (authored, verification pending) — see below;
  run/chat execution stays `unsupported`. Phase
  4C2R5/R6 (authored, verification pending) adds two real-UI startup
  diagnostic regressions: the warmed control and a COLD-START variant
  (async `start`, immediate first-foreground `resumeFromBackground`, then
  the actual controller navigation). Both await the ACTUAL shared-UI
  authenticated marker (`aria-label="个人中心"` with text 我的) — persisting
  across a bounded re-poll window so a transient render cannot pass — and
  always attach a bounded JSON diagnostic (page facts, startup collectors,
  engineReason/bootstrapError/lifecycleFailure tokens, bridge control
  outcome, first-observed text) via XCTAttachment. The blank-document
  problem on the normal Debug app remains OPEN — no product fix is claimed.
  Phase 4C3A (verified 2026-10-23 by the supervisor) added the native
  AES-256-GCM credential vault (`KeeCredentialVault`, CryptoKit only, one
  bounded versioned keyring Keychain item, explicit rotation retaining old
  keys). Phase 4C3B (authored, verification pending) WIRES it: the engine
  accepts an optional vault, publishes the synchronous strings-only
  `secrets.seal`/`secrets.open` facility in the PRIVATE trusted JSC only
  (bounds enforced before parse/crypto; failures throw fixed
  `keeco_secret_<op>_failed: CORRUPT|INVALIDATED|UNAVAILABLE: …` messages
  the shared adapter classifies; `open` never returns null), and production
  assembles ONE store + ONE vault through the `KeeCoAppHost.assembleRuntime`
  factory seam. apiKey saving over the wired vault now succeeds with only
  `hasCredential`/`credentialStatus` crossing (no plaintext, no preview, no
  ref); the unwired nil-vault fixture still proves the facility's honest
  ABSENCE. The master key and all rotation stay native-only.
- The shared owner's `capacitor.config` is not authored here; the prepare
  step validates it (canonical appId, no `server.url`/scheme/hostname
  keys) and packages the validated field values into a GENERATED native
  config with an explicit empty `packageClassList` (no additional
  auto-registered native plugins — upstream's builtins always register;
  the only web-admitted route is KeeCoHost via the controller and the
  message guard; unknown native plugins are rejected, never
  auto-enabled). The pinned `instanceDescriptor()` override ignores those
  keys regardless.
- The native `PRODUCT_BUNDLE_IDENTIFIER` is aligned to the shared config
  authority `ac.cn.tlaic.keeco` (tests `.tests` suffix); no entitlements
  existed under the previous id, so nothing else moves.
- Supervisor verification on 2026-10-22: final normal `Debug` simulator
  build passed; `NativeTests` installed and passed 125/125 tests, zero
  failures or skips, on an isolated iPhone 17 / iOS 26.5 simulator. This
  includes real SecItem, real WKWebView guard/asset fixtures, storage and
  lifecycle tests. It excludes production startup and shared business UI/core
  integration: `NativeTests` uses its explicitly isolated empty host.
  Evidence: `.local/ios-goal/phase3g-ios-debug-build.log`,
  `phase3g-native-tests.xcresult`, `phase3g-native-tests-summary.json`.
  The macOS runner separately passed 131/131 with one real-SecItem skip;
  shared adoption checks passed 87 tests and the 34-module identity closure.
  Xcode 26.6 (17F113), iOS SDK/platform support and simulator runtime are
  installed; global `xcode-select` resolves `/Applications/Xcode.app`.
  (Phase 4A/4B1 sources are LATER than this record — their verification is
  pending in the review doc.)
- No credentials, signing identities, push, store listing or publish step
  exists or is claimed.

## Build preconditions and remaining assets

1. macOS with Xcode 15+ (SPM resolves Capacitor from the network on first
   open; the package resolution itself is the first check of the exact pin).
2. Run the ONE-COMMAND prepare from the repo root BEFORE building — it
   produces every generated resource the App target references, so a fresh
   checkout without this step FAILS the build loudly instead of silently
   shipping absent artifacts:

   ```sh
   node apps/mobile/ios/App/prepare.mjs
   ```

   This iOS-owned prepare (phases 4B1/4C1) runs, in order:
   - the LATEST compiled `@keeco/contracts` exports FIRST
     (`tsc -b packages/contracts` via the workspace-installed TypeScript —
     phase 4C1: the shared UI build resolves the mobile-native-bridge
     surface through them, and a fresh adoption whose contracts outputs
     were stale/absent failed the UI build until `npm run build:test` was
     run; this prerequisite is iOS-owned and mutates no shared build
     script),
   - the SHARED web UI build (`npm run build:ui -w @keeco/mobile` →
     `apps/mobile/dist-ui`),
   - the trusted-ABI carrier build
     (`App/TrustedCarrier/build-carrier.mjs` — the shared trusted entries,
     shared reference host and the tiny iOS carrier entry bundled with
     esbuild into `App/Generated/keeco-trusted-carrier.js`; graph-verified:
     no Node builtins, no pg, no Cordis, the pinned uuid with its browser
     RNG path present),
   - a verbatim, hierarchy-preserving copy of `dist-ui` into
     `App/Generated/public` (symlinks refused; the immutable bundled public
     root, shipped as a folder reference so the app bundle's `public/` keeps
     the real asset tree),
   - the native `capacitor.config.json` GENERATED into `App/Generated/` —
     validated FIRST (appId must be the canonical `ac.cn.tlaic.keeco`,
     matching `PRODUCT_BUNDLE_IDENTIFIER`; `webDir` `dist-ui`; NO
     `server.url`/`iosScheme`/`hostname` keys — the native shell pins the
     local origin by code and refuses config drift; and NO
     `packageClassList` in the shared source), then written as the shared
     field values PLUS an explicit `packageClassList: []`: the bridge's
     RegistrationList requires the key (a missing one aborts plugin
     registration — observed in the phase 4B2 launch), and an empty list
     auto-registers NO additional native plugin — upstream's builtin
     plugins still register unconditionally in
     `CapacitorBridge.registerPlugins()`; the only WEB-ADMITTED plugin
     route is KeeCoHost, registered manually by the controller and gated
     by the message guard. Unexpected native plugin additions are
     rejected instead of auto-enabled. The generated
     artifact is deliberately NOT byte-identical to the shared source;
     the shared source file is never mutated.

   The script writes ONLY inside its own `App/Generated` subtree
   (git-ignored), never touches dist-ui or the shared config in place, and
   checks the ROOTS directly before either build runs (phase 4B2): its own
   `Generated` root must be a real directory (created if absent, never a
   symlink path) and the `dist-ui` root must not be a symlink — rechecked
   after the shared build, since an lstat of a child file resolves nothing
   about its parent. It runs no Capacitor sync — the hardened native
   project is never
   overwritten. Missing inputs fail with clear messages; the ABI
   conformance tests and the new assembly tests FAIL (never skip) on a
   missing generated artifact.

Then, from this directory:

```sh
open App/App.xcodeproj
# or:
xcodebuild -project App/App.xcodeproj -scheme App \
  -destination 'platform=iOS Simulator,name=iPhone 16' build
# Tests run in the NativeTests configuration (isolated empty host):
xcodebuild -project App/App.xcodeproj -scheme App \
  -destination 'platform=iOS Simulator,name=iPhone 16' test
```

No store listing, signing certificate, provisioning profile or real-device
run is claimed.

## Host-native verification (macOS, no Xcode needed)

`App/HostChecks/main.swift`: a standalone runner with behavior assertions
(no XCTest dependency) compiled DIRECTLY against the production native
sources — no forks, no shims. It covers SQLite semantics, the keychain
classification table (fake backend + a uniquely-scoped real SecItem section
that reports SKIP, not PASS, when the environment is unentitled),
fd-anchored private files, the RETIRED candidate engine's
ABI/validation/refusal behavior (non-production scope, exercised directly),
and the runtime's ASYNC lifecycle (bridged via the main run loop;
production code never blocks; the runtime fixtures inject their OWN fake
keychain service, so verification never touches production Keychain
storage; with no carrier resource in the macOS runner bundle the runtime
reports the honest shared-bundle-absent state). It is macOS host
verification ONLY — never iOS device acceptance, and it says nothing about
the UIKit/WebKit layer.

From `apps/mobile/ios`:

```sh
swiftc -O -swift-version 5 \
  App/App/KeeCo/KeeCoHostError.swift \
  App/App/KeeCo/KeeAdmissionControl.swift \
  App/App/KeeCo/KeeSqliteDatabase.swift \
  App/App/KeeCo/KeeKeychainStore.swift \
  App/App/KeeCo/KeePrivateFileStore.swift \
  App/App/KeeCo/KeeTrustedEngine.swift \
  App/App/KeeCo/KeeTrustedAbiEngine.swift \
  App/App/KeeCo/KeeTrustedRuntime.swift \
  App/HostChecks/main.swift \
  -framework JavaScriptCore -lsqlite3 \
  -o /tmp/keeco-hostchecks
# The runner REQUIRES a harness-owned fixture root (test harness only —
# production never reads this variable). It must exist, be an absolute,
# non-symlink directory owned by the current user; every fixture is a fresh
# mkdtemp child inside it and the root's cleanup belongs to the harness:
export KEECO_HOSTCHECK_ROOT="$(mktemp -d)"
/tmp/keeco-hostchecks; rc=$?   # exit 0 = all checks passed; FAIL lines otherwise
rm -rf "$KEECO_HOSTCHECK_ROOT"; exit $rc
```

Progress and failures are explicitly flushed (`fflush`), so even a mid-run
crash preserves the completed-section evidence in captured stdout.

The runner is deliberately NOT part of the Xcode targets (its top-level
`main.swift` cannot link into an app target); the native iOS XCTest sources
in `App/AppTests/` remain the in-project tests.

# KeeCo mobile

Android and iOS package the shared application UI. Business operations run in a
separate trusted JavaScript realm over native SQLite, cryptography, encrypted
credential storage, network and private-file facilities. The renderer never
receives database paths, host credentials or an entity-ID generator.

## Source owners

| Path                                                                    | Responsibility                                                                            |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `src/`                                                                  | Browser-safe contracts and native facility interfaces                                     |
| `host/trusted-entries.ts`                                               | Trusted lifecycle and shared owner composition                                            |
| `host/trusted-chat-entries.ts`, `host/harness-runtime.ts`               | Shared session admission, Harness orchestration, durable run recovery and model execution |
| `host/trusted-control-entries.ts`, `host/trusted-capability-entries.ts` | Shared run approval, capability settings and human decision owners                        |
| `host/trusted-memory-entries.ts`                                        | Shared memory documents, input selection and event trace access                           |
| `host/trusted-meeting-entries.ts`                                       | Shared meeting service, capture state, transcript and evidence binding                    |
| `host/trusted-speech-entries.ts`                                        | Shared ASR preferences, authorized model selection and bounded speech streams             |
| `host/trusted-attachment-entries.ts`                                    | Shared artifact metadata, authorization and chunked attachment operations                 |
| `host/trusted-device-entries.ts`                                        | Account-bound system operations, tool authorization and artifact import/export            |
| `android/`                                                              | Android WebView, QuickJS, SQLite, Android Keystore and native facilities                  |
| `ios/`                                                                  | WKWebView, JavaScriptCore, SQLite, Keychain and native facilities                         |
| `../../src/client/shared/api/mobileNativeTransport.ts`                  | Existing shared UI API contracts mapped to the typed native bridge                        |

The native hosts use the same session, meeting, artifact, model and Harness
owners as the desktop host. Phone-specific code adapts facilities and lifecycle;
it does not define a separate conversation or meeting data model. Shared file
content remains read-only in the phone UI.

Human decisions are session events. Tool approval is a separate single-call
contract. The preinstalled tool set uses shared capability discovery, meeting
and memory operations. Session-owned operations are allowed by default; explicit
ask/deny settings are enforced by the shared permission owner. This does not
establish support for every desktop plugin, skill or external agent. Unsupported aggregate pages are gated by the trusted host's
reported capabilities.

Personal streaming ASR currently accepts the OpenAI-compatible provider. The
settings page uses the host's supported provider/mode list; unsupported choices
are not presented as working saved settings. Enterprise speech uses the existing
connected-resource authorization owner.

## Phone facilities

Both hosts provide SMS composition, one contact phone-number selection, calendar
query/create, photo/video selection, image saving, file import/export, text
sharing, clipboard write, dialing and HTTPS opening. The shared conversation
menu offers photos/videos and files; shared file actions export through the
system document picker and save images to Photos. Other operations are registered
in the existing tool catalog and use the shared approval owner.

System operations require the app in the foreground. SMS is sent by the user in
the system editor; `opened` is never a delivery or save receipt. Contacts expose
only the chosen name and phone number. Calendar reads request OS permission and
return at most 100 events within 31 days; `truncated` requires a narrower query.
Calendar creation uses the system editor. No SMS or clipboard reading is exposed.
Weather is deferred at the user's request.

Files and media are bounded to 16 MB and imported into the existing authorized
artifact owner. Export accepts an attachment ID, not a path or arbitrary URL.
Image saving requires Android 10+; older Android hosts omit that action from
`device.describe`. iOS uses add-only Photos authorization. iOS 17+ event creation
uses EventKitUI without calendar-read access; older iOS needs legacy EventKit
authorization. File parsing/analysis still depends on the existing artifact
pipeline and is not implied by successful native file selection.

`device.start/poll/cancel` binds short-lived jobs to the current account. System
handles and document URLs remain native. Agent calls revalidate session and tool
authorization while waiting. Cancellation releases owned data and rejects late
results; Android cannot force-close another application's picker after it opens.

Incoming peer session approvals use the same `run.approval.decide` owner as
local controls. A peer needs an explicit `approval.respond` grant; the receiver
checks the requested session, run tenant and human owner before forwarding the
unchanged decision digest. Stale requests and persistent permission changes are
refused. This enables the approval adapter, not background execution of system
UI: native pickers and confirmation screens still require the phone foreground
and user interaction. Reverse computer-to-phone system-operation acceptance is
tracked separately from the adapter's protocol tests.

## Build

Use the workspace's Node version and installed Android/iOS toolchains.

Android launcher resources use the KeeCo artwork in `design/brand/app-square.svg`
and `app-round.svg`. `mipmap-anydpi-v24` contains the Android 7 vector icons;
`mipmap-anydpi-v26` uses the shared gradient background and transparent white
mark, including the themed monochrome layer. Keep these vectors aligned with
the brand sources when changing the artwork; do not restore Capacitor's template
PNG resources. The adaptive mark fits within the central 66dp safe circle.

```sh
node apps/mobile/scripts/build-trusted.mjs
node apps/mobile/scripts/build-ui.mjs
node apps/mobile/ios/App/prepare.mjs
apps/mobile/android/gradlew -p apps/mobile/android :app:assembleDebug :app:assembleDebugAndroidTest
```

Both trusted bundles are built from current workspace source. The shared build
policy rejects Node builtins, PostgreSQL and Node module loaders. It lowers async
functions and generators so the portable Harness preserves each run's async
context. Android's QuickJS adapter recognizes both native and tracked Promise
brands without changing their continuation handling.

`dist-trusted/` and the iOS generated carrier belong only to the trusted host.
They must never be copied into the renderer's public assets. Android `preBuild`
refreshes the shared UI assets. iOS requires `prepare.mjs` before Xcode builds.

For Android instrumentation, use the independent acceptance application ID on
a dedicated emulator, rather than installing over the daily app:

```sh
apps/mobile/android/gradlew -p apps/mobile/android -PkeecoTestBuildType=acceptance :app:assembleAcceptance :app:assembleAcceptanceAndroidTest
adb -s "$ANDROID_SERIAL" install -r apps/mobile/android/app/build/outputs/apk/acceptance/app-acceptance.apk
adb -s "$ANDROID_SERIAL" install -r apps/mobile/android/app/build/outputs/apk/androidTest/acceptance/app-acceptance-androidTest.apk
adb -s "$ANDROID_SERIAL" shell am instrument -w -r -e class ac.cn.tlaic.keeco.trusted.TrustedEngineInstrumentedTest ac.cn.tlaic.keeco.acceptance.test/androidx.test.runner.AndroidJUnitRunner
adb -s "$ANDROID_SERIAL" uninstall ac.cn.tlaic.keeco.acceptance.test
adb -s "$ANDROID_SERIAL" uninstall ac.cn.tlaic.keeco.acceptance
```

Set `ANDROID_SERIAL` to that emulator's actual serial. These tests execute the
packaged trusted bundle in native QuickJS with isolated SQLite files and secret
slots; they verify identity, authenticated plugin projections, restart and
lifecycle behavior. They make no model calls and do not establish physical-device
or background-recording acceptance. Gradle tracks workspace package sources,
export maps and mobile build scripts so changes to portable owners also rebuild
the trusted asset; package build outputs are excluded from those inputs.

## iPad and TestFlight packaging

Per the latest 2026-10-29 user decision, iPhone/iPad use TestFlight and the full
Mac desktop uses DMG. The iOS-on-Mac compatibility app is not the desktop
product; Mac testing is disabled in the KeeCo Internal TestFlight group.
Do not expose unsupported desktop capabilities by removing mobile availability
flags. See [Mac distribution decision](../../docs/plans/2026-10-29-mac-distribution-alignment.md).

iPad uses the shared wide navigation and compact navigation below the existing
viewport breakpoint. The native host offers the same destinations at either
size. All four iPad orientations and resizable windows are enabled; multiple
independent scenes remain disabled. File access retains the mobile host's
existing authorization and preview/export boundaries.

With Node 24 on PATH and an authorized Xcode developer account, run:

```sh
node apps/mobile/ios/package-testflight.mjs --version 0.0.17 --build 17
```

Use a fresh build number for every upload. The script rebuilds current workspace
assets, archives Release for iOS, and exports an App Store Connect IPA. It refuses
to overwrite an output directory. Signing/export errors retain the archive for
diagnosis. It does not upload or allocate testers; Apple validation, processing,
export compliance and TestFlight availability must be confirmed separately.

`KeeNativeBridgeIntegrationTests/testIPadWindowResizingRetainsDraftAndNativeNavigation`
uses isolated storage and the real native bridge to check iPad window dimensions,
draft retention and navigation. It makes no model calls. Physical multitasking,
floating/docked keyboards and TestFlight installation remain separate checks.

The app privacy manifest declares container/bundle file metadata access
(`C617.1`) and elapsed-time measurement for peer rate limits (`35F9.1`). SDKs
retain their own manifests. This is not a substitute for App Store Connect's
data-collection disclosures or the privacy policy for configured services.

## Verification boundaries

Native tests live in `android/app/src/androidTest` and `ios/App/AppTests`.
They use independent database and attachment directories and close their owners
before deleting them. Controlled protocol fixtures are regression tests, not
real-model acceptance. Real-model tests require an explicitly supplied isolated
gateway and skip when it is absent; no production credential is embedded in the
app or tests.

The real-service tests cover natural multi-turn chat, pending human completion
across host restart, real streaming ASR, attachment byte recovery and meeting
analysis through the shared runtime. Recording codec/playback tests distinguish
actual microphone capture from synthetic audio input. Test results must state
which platform, input source and path actually ran; compilation or a Node VM
pass is not native application acceptance.

Physical-device background recording, store signing/release, every desktop
plugin and arbitrary external tool approval remain separate acceptance scopes.
See [Android build](android/app/build.gradle), [iOS](ios/README.md), the
[trusted ABI](TRUSTED-ABI.md) and the
[isolated acceptance rules](../../scripts/acceptance/README.md).

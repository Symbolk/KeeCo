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
See [Android build](android/app/build.gradle.kts), [iOS](ios/README.md), the
[trusted ABI](TRUSTED-ABI.md) and the
[isolated acceptance rules](../../scripts/acceptance/README.md).

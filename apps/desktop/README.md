# KeeCo desktop host (`@keeco/desktop`)

Electron host for KeeCo's local-first mode. The desktop app is a **host**, not a
second backend: it reuses the existing web client and API, runs the backend as a
separate official Node 24 process, and keeps the master key in the OS keychain.

```
Renderer (existing src/client build, same-origin loopback)
  │  window.keecoHost (preload, sandbox + contextIsolation)
Electron main (window, tray, permissions, process lifecycle, keychain)
  │  private line protocol over UDS/named pipe (0700 dir, 0600 nonce)
Managed Node 24 backend (same Cordis/Session/Run/domain code)
  │  SQLite owner + FsBlobStore + OS keychain key port
Data root (0700): data/ objects/ work/ cache/ backups/ logs/ run/ vault/
```

## Test installer pipeline (2026-10-19)

`npm run desktop:package -- --platform darwin --arch arm64 --version 0.1.0-beta.2`
builds the current workspace in a fresh `.local/desktop-release/<version>/<target>`
directory. Use `--platform win32 --arch x64` for NSIS and `--platform darwin --arch x64`
for Intel DMG. `--work <new-directory>` chooses a new build directory; existing
directories are never overwritten. `--skip-build` is only for a workspace whose
server and client have already been built for the current sources.

The pipeline downloads SHA-256-pinned official Node archives, runs a scoped
`npm ci --omit=dev` in isolation, preserves runtime assets and physical workspace
module URLs without shipping symlinks, validates native architectures, and checks
every staged backend/runtime file against the actual application before signing.
Build output stays separate from the daily desktop process and data. The release
command never uploads automatically. macOS tests use ad-hoc signing; Windows
tests are unsigned. Neither counts as publisher signature verification.

Mount the DMG read-only, copy KeeCo.app into a temporary installation directory,
unmount it, then run:

```sh
node scripts/acceptance/desktop-package.mjs --app /absolute/test/KeeCo.app --version 0.1.0-beta.2 --evidence .local/desktop-acceptance
```

This launches the **installed binary** without a development backend override,
with isolated SQLite/attachments/cookies/browser profile/keychain service. It
checks startup, local account, built assets, settings, shutdown and restart,
then removes the disposable data and its own keychain item. `--hold` keeps the
test open for visual inspection until `<evidence>/continue` exists. Windows
installation is a separate real-machine gate owned by the tester, never inferred
from a successful cross-build. See [test installation instructions](../../docs/releases/desktop-0.1.0-beta.2.md).

After review, `scripts/release/gitee-release.mjs` publishes only an explicitly
listed, hashed asset set to a prerelease tied to an exact commit. It reads its
token from ignored `.local/gitee-release.token` (mode 0600), never argv or URLs.
Signing keys, personal config, the token, and acceptance databases are not assets.

The asset directory contains `RELEASE-NOTES.md` and `upload-plan.json` with
`version`, explicit `acceptance.macOS` / `acceptance.windows` records, and a
`files` array of `{name, bytes, sha256}`. Put only intended assets in that list.
For Gitee's 100 MB attachment limit, run
`node scripts/release/split-desktop-assets.mjs <asset-directory>` once on the
original installer plan. It creates 95 MB parts, verifies their reassembly,
and writes checksums and platform-specific merge instructions, including them
in the release body and refreshing its hash in the plan before upload.
The publisher downloads every attachment again to verify its full SHA-256.
`--update-notes` explicitly updates the notes of an existing prerelease.

## Layout and permissions

| Path                                                            | Purpose                                       | Mode                  |
| --------------------------------------------------------------- | --------------------------------------------- | --------------------- |
| `<dataRoot>/run/host-control.sock`                              | private control channel (Windows: named pipe) | 0700 dir, 0600 socket |
| `<dataRoot>/run/host-control.nonce`                             | one-time handshake nonce (path only on argv)  | 0600                  |
| `<dataRoot>/run/desktop-status.json`                            | sanitized status for diagnostics              | 0600                  |
| `<dataRoot>/vault/<keyId>.key`                                  | `safeStorage` ciphertext entries              | 0600                  |
| `<dataRoot>/logs/backend.log`                                   | managed backend stdout/stderr, 5 MiB rotation | 0600                  |
| `<dataRoot>/data`, `objects`, `work`, `cache`, `backups`, `tmp` | local profile storage                         | 0700                  |

Default data root is `~/.keeco`. On restricted hosts where HOME is read-only the
host maps the same layout to the app-private directory and says so in status;
an explicitly chosen (`--data-root` or settings) unwritable root is a startup
failure, never a silent fallback.

## Security invariants

- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`,
  `webviewTag: false`; the web client is served from one loopback origin.
- Preload exposes five operations only: status read, status subscription,
  data-root picker, reveal data root, file-selection tokens. No generic IPC, no
  shell, no paths, no fetch proxy.
- Every IPC handler checks `event.sender === mainWindow.webContents` and
  `senderFrame.parent === null` and the frame URL's origin.
- Navigation to another origin is blocked (https links open in the system
  browser); downloads and permissions are allowed only from the trusted origin;
  clipboard-sanitized-write and fullscreen are the only permission grants.
- The master key never enters argv, URLs, renderer memory, YAML, logs or
  messages. The backend fetches it through `vault.get` on the private channel;
  when the OS keychain is unavailable the vault reports `unavailable` and the
  capability is locked (no dev-key fallback).
- One business runtime only: the managed backend. The Electron main process
  mounts no Cordis Context and runs no business code.
- Single instance lock prevents two SQLite owners. Closing the window hides to
  the tray when a tray exists; real quit drains the backend (SIGTERM, bounded
  grace, then SIGKILL) and reports an unclean drain with exit code 1. No
  background service is installed.

## Platform support (honest matrix)

| Platform                            | Host code                                                                                                                                                                          | OS keychain                                                                                                                                 | Evidence                                                      |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| macOS 14+ (arm64/x64)               | implemented                                                                                                                                                                        | Keychain via `safeStorage`                                                                                                                  | development platform; **not yet verified** (pending A01 gate) |
| Windows 11 (x64/arm64)              | implemented                                                                                                                                                                        | DPAPI via `safeStorage`                                                                                                                     | **not verified**; no signing certificate                      |
| Linux (AppImage/deb)                | implemented                                                                                                                                                                        | libsecret/kwallet only; `basic_text` is refused                                                                                             | **not verified**                                              |
| Mobile (iOS/Android)                | not Electron; see `apps/mobile` (M0 entry + shell surface; M1 driver bridge, offline queue, drafts, authorization cache, local default and host composition; M2 ledger adaptation) | platform keystore required; the M1 loop and M2 execution are written but **unverified on a device**, blocked on toolchain/device validation |
| Wearable / restricted IoT / gateway | see `apps/device-host`                                                                                                                                                             | device-specific                                                                                                                             | hardware models unknown; protocol work continues              |

Desktop support is not "macOS only": Windows/Linux code paths exist and are
listed as unverified until run on real machines.

## Build and run (A01 integrates the scripts)

The manifest and tsconfig are owned by A01; exact content is in
`.local/edge-cloud-agents/A05.md`. Once present:

```sh
npm run build:server                      # packages + apps/api dist
npm run build:client                      # dist/client
tsc -b apps/desktop
cp apps/desktop/src/preload.cjs apps/desktop/dist/preload.cjs
electron apps/desktop --node-binary /path/to/node-24/bin/node
```

`--node-binary` is required in development on purpose: Electron's embedded Node
is not assumed to match Node 24 / `node:sqlite` ABI. In a packaged build the
bundled runtime is used.

日常本地开发使用根目录的 `scripts/dev.ts`。它从当前工作区启动桌面应用，
自动复制并监听 sandbox preload，继续负责 TypeScript 编译、后端重启与 Vite 热更新。
macOS 启动时只调整 npm Electron 开发运行时未密封的 `Info.plist` 显示名。
保持原始可执行文件、路径和签名，避免改变既有钥匙串访问身份；依赖重装后自动重新应用。
若运行时已经密封签名则明确报错，不修改签名。业务源码与编译产物始终来自当前工作区。

原生菜单为 KeeCo、编辑、前往、视图、窗口。设置和前往使用现有前端路由，
页面订阅桥接后才启用，刷新或崩溃时停用；浏览器访问无需桌面桥接。
编辑、缩放、全屏和窗口操作使用系统角色，退出沿用宿主的后端清理流程。
开发者工具和界面重载只在开发版显示。

Launch flags owned by the host:

| Flag                                                  | Meaning                                         |
| ----------------------------------------------------- | ----------------------------------------------- |
| `--data-root <abs>`                                   | pin the data root (also disables the UI picker) |
| `--backend-entry <file>`                              | override the backend entrypoint (development)   |
| `--node-binary <file>`                                | official Node 24 runtime for the backend        |
| `--startup-timeout-ms <n>` / `--drain-timeout-ms <n>` | readiness / drain bounds                        |
| `--no-tray`                                           | disable tray hiding                             |
| `--acceptance`                                        | reserved for isolated acceptance runs           |

## Packaging

`electron-builder.yml` consumes staged inputs produced by the release step:
`staging/node` (official Node 24, SHA-256 pinned in the release manifest) and
`staging/backend` (production-only install of the backend workspace, native
modules rebuilt for the bundled Node ABI). The staging step and lockfile are
A01-owned; A05 does not install dependencies.

```sh
node apps/desktop/scripts/verify-package.mjs --resources <staged-resources> [--app <bundle>] [--strict]
```

The verifier checks the bundled Node version, a real `node:sqlite` create +
`VACUUM INTO` restore drill, backend entrypoint, numbered migrations, client
assets, the sealed config template, signature state and update-channel state.
Missing certificates or an installed build are reported as `blocked`, never
`pass`.

Update policy: no feed is configured. When one exists it must be signed and a
failed update must leave the current version runnable; the installed-build
drill is listed as blocked until a signed release exists. Backups live under
`<dataRoot>/backups`; restore is performed against a **new** isolated data root
and takes effect only after explicit user enablement (no overwrite of the live
personal database).

## Host drills (D / 06b、08 — written down, not executed)

The host-side half of the failure/upgrade/recovery drills. Backend-run
semantics belong to A04's ledger; the host verifies process, permissions and
honest status around them:

- crash mid-run → the supervisor reports `restarting` then `ready` with a
  restart count; the UI never shows "completed" based on process liveness;
- real quit during work → SIGTERM, bounded drain, SIGKILL only after the
  grace; an unclean drain exits non-zero and is reported as failed;
- upgrade while running → old version drains before the new one starts; a
  failed update leaves the current version runnable (update feed unconfigured
  today, so this stays `blocked` in the verifier);
- backup/restore → restore goes to a new isolated data root and takes effect
  only after explicit enablement; the live personal database is never
  overwritten;
- keychain becomes unavailable mid-session → vault reports `unavailable`,
  credential features lock, no dev-key fallback;
- budget reconciliation is displayed from backend receipts, never recomputed
  or released by the host.

None of these can be claimed until the isolated acceptance batch runs; they
are listed so the acceptance matrix (138 items: 101 base + 32 guard
supplements + R25–R29) can map them to concrete commands. The
per-item procedures and evidence rules for every A05-owned matrix entry
(H02/S13/S23/U01–U04, the blocked hardware/network rows and the test rows)
are in `MANUAL-ACCEPTANCE.md` — `manual`/`blocked` never count as passed.

## Version lock list (A05 proposes; A01 owns the lockfile)

| Component        | Proposed pin                                                | Verification                                                                  |
| ---------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Electron         | `44.5.1` (exact)                                            | `electron --version` in the staged app; mismatch is a startup/package failure |
| electron-builder | `26.17.0` (dev)                                             | build step version, recorded in the release manifest                          |
| Bundled Node     | official Node 24.x matching `.nvmrc`/`engines` (`>=24 <25`) | `node --version` on the bundled binary; `verify-package.mjs` refuses non-24   |
| SQLite           | `node:sqlite` from the bundled Node                         | create + `VACUUM INTO` restore drill in `verify-package.mjs`                  |
| Client build     | existing `src/client` toolchain, unchanged                  | `dist/client/index.html` asset check                                          |

A05 does not edit `package.json`, `tsconfig` or lockfiles; the exact manifest
request is in `.local/edge-cloud-agents/A05.md`. A version that cannot be
verified on a platform stays listed as unverified there.

## Known external blockers

- Windows/macOS signing certificates and notarization credentials.
- Windows and Linux real-machine runs (including tray/keychain backends).
- Mobile device/toolchain availability and platform keystore/signing. The M0
  shell surface, the M1 port seams plus host composition, and the M2 ledger
  adaptation plus executor lane are **written** (`apps/mobile/README.md`) but
  there is no device implementation and no mobile app loop running on hardware.
- Real IoT/wearable hardware models for device-host validation.

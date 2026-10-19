/**
 * KeeCo desktop host — Electron main process.
 *
 * Boundaries this file enforces:
 * - One business runtime only: the managed Node 24 backend process. The main
 *   process never mounts a Cordis Context and never runs business code.
 * - The renderer is the existing web client on one loopback origin, with Node
 *   integration off and sandbox on. Host capabilities reach it only through the
 *   narrow preload bridge and sender-checked IPC.
 * - Secrets: the master key lives in the OS keychain (safeStorage) and reaches
 *   the backend only over the private host-control channel.
 * - Lifecycle: single instance; window close hides to the tray when a tray
 *   exists; real quit drains the backend with a bounded timeout.
 */

import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  safeStorage,
  session,
  shell,
  Tray,
  type Event as ElectronEvent,
  type IpcMainInvokeEvent
} from 'electron';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { basename, extname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BackendSupervisor,
  buildBackendEnvironment,
  type BackendExitReport
} from './backend-supervisor.js';
import type { ControlFileSelectionPort } from './control-core.js';
import {
  DesktopBootstrapError,
  dataRootLabel,
  desktopLayout,
  ensureDesktopDirectories,
  parseDesktopArgs,
  prepareDesktopConfig,
  readDesktopSettings,
  resolveDataRoot,
  writeDesktopSettings,
  writeJsonAtomically,
  type DesktopArgs,
  type DesktopLayout,
  type PreparedDesktopConfig
} from './config-bootstrap.js';
import { HostControlServer } from './host-control.js';
import {
  HOST_IPC,
  HOST_PROTOCOL_VERSION,
  type BackendSnapshot,
  type ChosenFile,
  type DataRootChoice,
  type DesktopHostStatus,
  type PickFilesOptions,
  type VaultSnapshot
} from './protocol.js';
import { OsKeyVault, VaultError } from './vault.js';
import {
  createSenderGuard,
  installSessionGuards,
  installWebContentsGuards
} from './window-security.js';

import { applicationMenu } from './application-menu.js';

const APP_NAME = 'KeeCo';
const STARTUP_TIMEOUT_MS = 60_000;
const DRAIN_TIMEOUT_MS = 15_000;
const MAX_BACKEND_RESTARTS = 3;
const FILE_TOKEN_TTL_MS = 10 * 60 * 1000;
const MAX_PICKED_FILES = 32;
const TRAY_ICON_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAUElEQVR42mNgGJSAvyyvBIhPA/FPKAaxS4jRqARV/B8HBskp4TMAn2a4Ific/Z9IXEKu7bhdAQ0sYg34SRMDKPYCZYFIcTRSJSFRnJQHBAAAq6jl/STrkOkAAAAASUVORK5CYII=';

const HERE = fileURLToPath(new URL('.', import.meta.url));

const launchArgs = parseDesktopArgs(process.argv.slice(1));
if (
  launchArgs.acceptance &&
  (!launchArgs.dataRoot || !app.commandLine.hasSwitch('user-data-dir'))
) {
  throw new Error('Desktop acceptance requires explicit --data-root and --user-data-dir');
}
// An isolated data directory alone does not isolate Chromium's macOS keychain
// service. Give acceptance runs their own service before app readiness; never
// ask a test build to read or replace the daily app's Safe Storage key.
app.setName(
  launchArgs.acceptance
    ? `KeeCo Acceptance ${createHash('sha256').update(launchArgs.dataRoot!).digest('hex').slice(0, 16)}`
    : APP_NAME
);
app.enableSandbox();

class FileSelections implements ControlFileSelectionPort {
  private readonly entries = new Map<string, { path: string; name: string; expiresAt: number }>();

  add(path: string): string {
    this.prune();
    const token = `fsel_${randomBytes(16).toString('hex')}`;
    this.entries.set(token, {
      path,
      name: basename(path),
      expiresAt: Date.now() + FILE_TOKEN_TTL_MS
    });
    return token;
  }

  resolve(token: string): { path: string; name: string } | null {
    this.prune();
    const entry = this.entries.get(token);
    if (entry === undefined) return null;
    // One-time: a resolved token is gone even if the backend asks again.
    this.entries.delete(token);
    return { path: entry.path, name: entry.name };
  }

  private prune(): void {
    const now = Date.now();
    for (const [token, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(token);
    }
  }
}

class DesktopHost {
  private readonly args: DesktopArgs;
  private window: BrowserWindow | null = null;
  private tray: Tray | null = null;
  private trayReason: string | null = null;
  private supervisor: BackendSupervisor | null = null;
  private control: HostControlServer | null = null;
  private vault: OsKeyVault | null = null;
  private layout: DesktopLayout | null = null;
  private config: PreparedDesktopConfig | null = null;
  private origin: string | null = null;
  private files = new FileSelections();
  private settingsPath = '';
  private homeDir = '';
  private defaultRoot = '';
  private activeRoot = '';
  private dataRootCustom = false;
  private pendingDataRoot: string | null = null;
  private vaultSnapshot: VaultSnapshot = {
    state: 'unavailable',
    backend: 'none',
    platform: process.platform,
    keyCount: 0,
    reason: 'vault_not_initialized'
  };
  private fatalError: { code: string; message: string } | null = null;
  private lastStatus: DesktopHostStatus | null = null;
  private statusWriteChain: Promise<void> = Promise.resolve();
  private quitting = false;
  private shutdownComplete = false;
  private shutdownPromise: Promise<void> | null = null;
  private relaunchRequested = false;
  private exitCode = 0;
  private rendererCrashes = 0;

  constructor(args: DesktopArgs) {
    this.args = args;
  }

  async start(): Promise<void> {
    await app.whenReady();
    this.installMenu();
    session.defaultSession.setSpellCheckerEnabled(false);
    installWebContentsGuards(app, () => this.origin);
    installSessionGuards(session.defaultSession, () => this.origin);
    this.registerIpc();

    try {
      await this.prepareHost();
      await this.startBackend();
      this.createWindow();
      await this.loadRenderer();
    } catch (error) {
      this.reportFatal(error);
    }
    this.publishStatus();
  }

  /* ---------------------------------------------------------------------- */
  /* Startup                                                                 */
  /* ---------------------------------------------------------------------- */

  private async prepareHost(): Promise<void> {
    const platform = process.platform;
    this.homeDir = app.getPath('home');
    const userData = app.getPath('userData');
    await mkdir(userData, { recursive: true, mode: 0o700 }).catch(() => undefined);
    this.settingsPath = join(userData, 'desktop-settings.json');
    const settings = await readDesktopSettings(this.settingsPath);
    this.defaultRoot = join(this.homeDir, '.keeco');

    let resolution = resolveDataRoot({
      argvValue: this.args.dataRoot,
      settingsValue: settings.dataRoot,
      defaultRoot: this.defaultRoot
    });
    try {
      await ensureDesktopDirectories(
        desktopLayout(resolution.path, platform, app.getPath('temp')),
        platform
      );
    } catch {
      // A restricted host (read-only HOME, managed device) maps the logical
      // `.keeco` layout onto the app-private directory instead of failing.
      if (this.args.dataRoot !== null || resolution.path !== this.defaultRoot) {
        throw new DesktopBootstrapError(
          'desktop_data_root_unwritable',
          'The chosen data root is not writable on this host.'
        );
      }
      const fallback = join(userData, 'data');
      await ensureDesktopDirectories(
        desktopLayout(fallback, platform, app.getPath('temp')),
        platform
      );
      resolution = { path: fallback, custom: true };
    }

    this.activeRoot = resolution.path;
    this.dataRootCustom = resolution.custom;
    this.layout = desktopLayout(this.activeRoot, platform, app.getPath('temp'));

    this.vault = new OsKeyVault({
      directory: this.layout.vault,
      safeStorage,
      platform
    });
    await this.refreshVault();

    const templatePath = app.isPackaged
      ? join(process.resourcesPath, 'config.desktop.yaml')
      : join(app.getAppPath(), 'resources', 'config.desktop.yaml');
    const templateText = await readFile(templatePath, 'utf8').catch(() => {
      throw new DesktopBootstrapError(
        'desktop_template_missing',
        'The desktop config template is missing.'
      );
    });

    this.control = await HostControlServer.start({
      socketPath: this.layout.socketPath,
      noncePath: this.layout.noncePath,
      vault: this.vault,
      files: this.files,
      hostInfo: {
        appVersion: app.getVersion(),
        platform,
        arch: process.arch,
        packaged: app.isPackaged,
        protocol: HOST_PROTOCOL_VERSION
      },
      platform,
      log: (event, detail) => this.log(event, detail)
    });

    this.config = await prepareDesktopConfig({
      layout: this.layout,
      templateText: this.args.acceptance
        ? templateText.replace('cookieName: keeco_desktop', 'cookieName: keeco_desktop_acceptance')
        : templateText,
      platform
    });
    this.origin = this.config.origin;
    this.log('host_prepared', this.config.created ? 'config_created' : 'config_existing');
  }

  private async startBackend(): Promise<void> {
    const layout = this.requireLayout();
    const config = this.requireConfig();
    const control = this.control;
    if (control === null)
      throw new DesktopBootstrapError('desktop_start_failed', 'Host control is not running.');

    const platform = process.platform;
    const runtimeRoot = this.resolveRuntimeRoot();
    // The managed backend is the personal-local entry, never the PostgreSQL
    // ingress (`index.js`): the ingress refuses a personal config outright
    // (persistent identity storage is required) and would never mount the
    // SQLite owner. One entry, one composition.
    const backendEntry =
      this.args.backendEntry ??
      (app.isPackaged
        ? join(process.resourcesPath, 'backend', 'apps', 'api', 'dist', 'local-entry.js')
        : join(runtimeRoot, 'apps', 'api', 'dist', 'local-entry.js'));
    if (!existsSync(backendEntry)) {
      throw new DesktopBootstrapError(
        'desktop_backend_missing',
        'The bundled personal-local backend entrypoint (local-entry.js) was not found. Build the server before launching the desktop host.'
      );
    }

    const nodeBinary = this.args.nodeBinary ?? this.defaultNodeBinary();
    if (nodeBinary === null || (isAbsolute(nodeBinary) && !existsSync(nodeBinary))) {
      throw new DesktopBootstrapError(
        'desktop_node_runtime_missing',
        'A packaged Node 24 runtime was not found. Pass --node-binary or build the desktop bundle.'
      );
    }

    const env = buildBackendEnvironment({
      platform,
      homeDir: layout.data,
      tmpDir: layout.tmp,
      ...(platform === 'win32' ? { systemRoot: this.windowsSystemRoot() } : {})
    });

    this.supervisor = new BackendSupervisor({
      nodeBinary,
      entry: backendEntry,
      // Startup protocol (frozen with A01): the config file is the only
      // source of the data root and port — `personal.dataRoot` / `server.port`
      // are rendered into it before launch, so nothing is passed twice. Host
      // control is the one channel that must travel on argv (paths only).
      args: [
        '--config',
        config.configPath,
        '--host-control',
        control.socketPath,
        '--host-control-handshake',
        control.noncePath
      ],
      cwd: runtimeRoot,
      env,
      port: config.port,
      logFile: layout.logPath,
      startupTimeoutMs: this.args.startupTimeoutMs ?? STARTUP_TIMEOUT_MS,
      drainTimeoutMs: this.args.drainTimeoutMs ?? DRAIN_TIMEOUT_MS,
      maxRestarts: MAX_BACKEND_RESTARTS,
      onStatus: () => this.publishStatus(),
      log: (event, detail) => this.log(event, detail)
    });

    await this.supervisor.start();
  }

  private defaultNodeBinary(): string | null {
    if (app.isPackaged) {
      return join(
        process.resourcesPath,
        'node',
        process.platform === 'win32' ? 'node.exe' : join('bin', 'node')
      );
    }
    return this.args.nodeBinary;
  }

  private resolveRuntimeRoot(): string {
    if (app.isPackaged) return process.resourcesPath;
    const appPath = app.getAppPath();
    const parent = join(appPath, '..');
    const candidate = join(parent, '..');
    if (existsSync(join(candidate, 'apps', 'api'))) return candidate;
    if (existsSync(join(parent, 'apps', 'api'))) return parent;
    return appPath;
  }

  private windowsSystemRoot(): string {
    for (const candidate of ['C:\\Windows', 'D:\\Windows']) {
      if (existsSync(candidate)) return candidate;
    }
    throw new DesktopBootstrapError(
      'desktop_system_root_unknown',
      'Could not locate the Windows system directory for the managed process environment.'
    );
  }

  /* ---------------------------------------------------------------------- */
  /* Window, tray, menu                                                      */
  /* ---------------------------------------------------------------------- */

  private createWindow(): void {
    const window = new BrowserWindow({
      width: 1280,
      height: 860,
      minWidth: 960,
      minHeight: 640,
      show: false,
      backgroundColor: '#0f1115',
      title: APP_NAME,
      webPreferences: {
        preload: join(HERE, 'preload.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        webviewTag: false,
        spellcheck: false,
        webSecurity: true,
        allowRunningInsecureContent: false
      }
    });
    this.window = window;

    window.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
      if (mainFrame && !inPlace) this.setMenuReady(false);
    });
    window.webContents.on('render-process-gone', () => this.setMenuReady(false));

    window.on('close', (event) => {
      if (this.quitting) return;
      if (this.tray !== null) {
        event.preventDefault();
        window.hide();
        this.publishStatus();
      }
    });
    window.on('closed', () => {
      this.window = null;
    });
    window.webContents.on('render-process-gone', (_event, details) => {
      if (details.reason === 'clean-exit' || this.quitting) return;
      this.rendererCrashes += 1;
      this.log('renderer_gone', details.reason);
      if (this.rendererCrashes <= 2 && !window.isDestroyed()) {
        setTimeout(() => {
          if (!window.isDestroyed()) window.reload();
        }, 500);
      } else {
        void dialog.showMessageBox(window, {
          type: 'error',
          message: '界面进程反复崩溃',
          detail: '请退出并重新打开 KeeCo。已保存的数据不会丢失。'
        });
      }
    });
    window.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (!isMainFrame || this.quitting) return;
      this.log('renderer_load_failed', `${code}:${description}`);
      void dialog.showMessageBox(window, {
        type: 'error',
        message: '界面加载失败',
        detail: `无法打开本地界面（${code}）。请退出后重新启动 KeeCo。`
      });
      void url;
    });

    this.createTray(window);
  }

  private createTray(window: BrowserWindow): void {
    if (this.args.noTray) {
      this.trayReason = 'disabled_by_launch_option';
      return;
    }
    try {
      const icon = nativeImage.createFromBuffer(Buffer.from(TRAY_ICON_PNG, 'base64'));
      const tray = new Tray(icon);
      tray.setToolTip(APP_NAME);
      tray.on('click', () => {
        this.show();
      });
      tray.setContextMenu(
        Menu.buildFromTemplate([
          { label: '显示 KeeCo', click: () => this.show() },
          { type: 'separator' },
          { label: '退出', click: () => this.requestQuit('tray-quit') }
        ])
      );
      this.tray = tray;
    } catch (error) {
      this.trayReason = 'tray_unavailable';
      this.log('tray_unavailable', error instanceof Error ? error.name : 'unknown');
    }
    void window;
  }

  private installMenu(): void {
    app.setAboutPanelOptions({ applicationName: APP_NAME, applicationVersion: app.getVersion() });
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        applicationMenu({
          platform: process.platform,
          packaged: app.isPackaged,
          navigate: (path) => {
            const window = this.window;
            if (!window || window.isDestroyed() || this.quitting) return;
            this.show();
            window.webContents.send(HOST_IPC.navigate, path);
          },
          show: () => this.show(),
          quit: () => this.requestQuit('menu-quit')
        })
      )
    );
  }

  private setMenuReady(ready: boolean): void {
    for (const item of Menu.getApplicationMenu()?.items ?? []) {
      for (const child of item.submenu?.items ?? []) {
        if (child.id?.startsWith('navigate:')) child.enabled = ready;
      }
    }
  }

  private async loadRenderer(): Promise<void> {
    const window = this.window;
    const origin = this.origin;
    if (window === null || origin === null)
      throw new DesktopBootstrapError('desktop_start_failed', 'No window.');
    // A ready backend is not the same as a renderable one: the personal-local
    // entry answers a JSON 404 on `/` until it serves the built client. Loading
    // that into the window looks like a crash, so the host reports the real
    // cause instead of showing an error document as the app.
    const contentType = await this.probeRenderer(origin);
    if (!contentType.startsWith('text/html')) {
      throw new DesktopBootstrapError(
        'desktop_renderer_missing',
        'The local backend is running but does not serve the built web client. Build the client (npm run build:client) and make sure the personal-local entry serves dist/client on the same origin.'
      );
    }
    await window.loadURL(`${origin}/`);
    window.show();
    window.focus();
  }

  /** Content type of the renderer entry, or '' when the probe cannot answer. */
  private async probeRenderer(origin: string): Promise<string> {
    try {
      const response = await fetch(`${origin}/`, {
        redirect: 'manual',
        signal: AbortSignal.timeout(5_000)
      });
      return response.headers.get('content-type') ?? '';
    } catch {
      return '';
    }
  }

  private reportFatal(error: unknown): void {
    const code =
      error instanceof DesktopBootstrapError
        ? error.code
        : error instanceof Error && /^[a-z0-9_]+$/u.test(error.message)
          ? error.message
          : 'desktop_start_failed';
    const message =
      error instanceof DesktopBootstrapError
        ? error.message
        : 'KeeCo could not start its local backend. Check the desktop log and try again.';
    this.setMenuReady(false);
    this.fatalError = { code, message };
    this.log('host_fatal', code);
    this.publishStatus();
    this.createFatalWindow(code, message);
  }

  /** Bootstrap failure surface: opaque origin, no preload, no bridge. */
  private createFatalWindow(code: string, message: string): void {
    if (this.window !== null && !this.window.isDestroyed()) {
      void this.window.loadURL(fatalPageUrl(code, message));
      this.window.show();
      return;
    }
    const window = new BrowserWindow({
      width: 720,
      height: 460,
      show: false,
      backgroundColor: '#0f1115',
      title: `${APP_NAME} — 启动失败`,
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webviewTag: false
      }
    });
    this.window = window;
    window.on('closed', () => {
      this.window = null;
    });
    void window.loadURL(fatalPageUrl(code, message)).then(() => window.show());
  }

  /* ---------------------------------------------------------------------- */
  /* IPC                                                                     */
  /* ---------------------------------------------------------------------- */

  private registerIpc(): void {
    const guard = createSenderGuard(
      () => this.window,
      () => this.origin
    );

    ipcMain.on(HOST_IPC.menuReady, (event, ready: unknown) => {
      if (!guard(event)) return;
      this.setMenuReady(ready === true);
    });

    let performanceSample:
      | { cpuPercent: number; memoryBytes: number; processCount: number; sampledAt: string }
      | undefined;
    let measuredAt = 0;
    ipcMain.handle(HOST_IPC.getPerformance, (event: IpcMainInvokeEvent) => {
      this.assertSender(guard(event));
      if (!performanceSample || Date.now() - measuredAt >= 5000) {
        const metrics = app.getAppMetrics();
        performanceSample = {
          cpuPercent: metrics.reduce((sum, item) => sum + item.cpu.percentCPUUsage, 0),
          memoryBytes: metrics.reduce((sum, item) => sum + item.memory.workingSetSize * 1024, 0),
          processCount: metrics.length,
          sampledAt: new Date().toISOString()
        };
        measuredAt = Date.now();
      }
      return performanceSample;
    });
    ipcMain.handle(HOST_IPC.getStatus, (event: IpcMainInvokeEvent) => {
      this.assertSender(guard(event));
      return this.lastStatus ?? this.buildStatus();
    });
    ipcMain.handle(
      HOST_IPC.chooseDataRoot,
      async (event: IpcMainInvokeEvent): Promise<DataRootChoice> => {
        this.assertSender(guard(event));
        return this.chooseDataRoot();
      }
    );
    ipcMain.handle(HOST_IPC.revealDataRoot, async (event: IpcMainInvokeEvent) => {
      this.assertSender(guard(event));
      const error = await shell.openPath(this.requireLayout().root);
      return { opened: error === '' };
    });
    ipcMain.handle(
      HOST_IPC.pickFiles,
      async (event: IpcMainInvokeEvent, options: unknown): Promise<ChosenFile[]> => {
        this.assertSender(guard(event));
        return this.pickFiles(isPickFilesOptions(options) ? options : {});
      }
    );
  }

  private assertSender(allowed: boolean): void {
    if (!allowed) {
      throw new Error('host_ipc_denied');
    }
  }

  private async chooseDataRoot(): Promise<DataRootChoice> {
    if (this.args.dataRoot !== null) {
      return { canceled: true, label: null, requiresRestart: false };
    }
    const window = this.window;
    if (window === null) return { canceled: true, label: null, requiresRestart: false };
    const result = await dialog.showOpenDialog(window, {
      title: '选择 KeeCo 数据目录',
      properties: ['openDirectory', 'createDirectory']
    });
    const chosen = result.filePaths[0];
    if (result.canceled || chosen === undefined) {
      return { canceled: true, label: null, requiresRestart: false };
    }
    if (chosen === this.activeRoot) {
      this.pendingDataRoot = null;
      this.publishStatus();
      return {
        canceled: false,
        label: dataRootLabel(chosen, this.homeDir),
        requiresRestart: false
      };
    }
    await writeDesktopSettings(this.settingsPath, { v: 1, dataRoot: chosen }, process.platform);
    this.pendingDataRoot = chosen;
    this.publishStatus();
    const decision = await dialog.showMessageBox(window, {
      type: 'question',
      buttons: ['稍后', '立即重启'],
      defaultId: 0,
      cancelId: 0,
      message: '数据目录已更改',
      detail: '新的数据目录将在 KeeCo 重启后生效；当前会话的数据不会被移动或删除。'
    });
    if (decision.response === 1) {
      this.relaunchRequested = true;
      this.requestQuit('data-root-restart');
    }
    return {
      canceled: false,
      label: dataRootLabel(chosen, this.homeDir),
      requiresRestart: true
    };
  }

  private async pickFiles(options: PickFilesOptions): Promise<ChosenFile[]> {
    const window = this.window;
    if (window === null) return [];
    const accept = normalizeAccept(options.accept);
    const dialogOptions = {
      title: '选择要交给 KeeCo 的文件',
      properties: (options.multiple === true
        ? ['openFile', 'multiSelections']
        : ['openFile']) as Array<'openFile' | 'multiSelections'>,
      ...(accept.length > 0 ? { filters: [{ name: 'Files', extensions: accept }] } : {})
    };
    const result = await dialog.showOpenDialog(window, dialogOptions);
    if (result.canceled) return [];
    const paths = result.filePaths.slice(0, MAX_PICKED_FILES);
    const chosen: ChosenFile[] = [];
    for (const path of paths) {
      const size = await stat(path)
        .then((info) => info.size)
        .catch(() => 0);
      chosen.push({
        token: this.files.add(path),
        name: basename(path),
        size,
        mediaType: mediaTypeFor(path)
      });
    }
    return chosen;
  }

  /* ---------------------------------------------------------------------- */
  /* Status                                                                  */
  /* ---------------------------------------------------------------------- */

  private buildStatus(): DesktopHostStatus {
    const backend: BackendSnapshot =
      this.fatalError !== null
        ? {
            phase: 'failed',
            origin: null,
            pid: null,
            restarts: 0,
            startedAt: null,
            lastError: this.fatalError
          }
        : (this.supervisor?.snapshot() ?? {
            phase: 'starting',
            origin: null,
            pid: null,
            restarts: 0,
            startedAt: null,
            lastError: null
          });
    return {
      version: 1,
      app: {
        version: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        packaged: app.isPackaged
      },
      backend,
      vault: this.vaultSnapshot,
      dataRoot: {
        label: this.activeRoot === '' ? '—' : dataRootLabel(this.activeRoot, this.homeDir),
        custom: this.dataRootCustom,
        requiresRestart: this.pendingDataRoot !== null && this.pendingDataRoot !== this.activeRoot,
        locked: this.args.dataRoot !== null
      },
      tray: { enabled: this.tray !== null, reason: this.trayReason },
      capabilities: {
        localBackend: backend.phase === 'ready',
        osKeychain: this.vaultSnapshot.state === 'available',
        arbitraryFileSystem: false,
        shellExecution: false,
        backgroundService: false,
        secondCordisRuntime: false
      },
      updatedAt: new Date().toISOString()
    };
  }

  private publishStatus(): void {
    const status = this.buildStatus();
    this.lastStatus = status;
    const window = this.window;
    if (window !== null && !window.isDestroyed()) {
      window.webContents.send(HOST_IPC.statusChanged, status);
    }
    const layout = this.layout;
    if (layout !== null) {
      this.statusWriteChain = this.statusWriteChain
        .then(() => writeJsonAtomically(layout.statusPath, status, process.platform))
        .catch(() => undefined);
    }
  }

  private async refreshVault(): Promise<void> {
    const vault = this.vault;
    if (vault === null) return;
    let snapshot: VaultSnapshot;
    try {
      const status = await vault.status();
      snapshot = {
        state: status.state,
        backend: 'os-keychain',
        platform: process.platform,
        keyCount: status.keyCount,
        reason: status.reason
      };
      if (status.state === 'available' && !(await vault.list()).includes('master')) {
        await vault.put('master', randomBytes(32).toString('base64'));
        const refreshed = await vault.status();
        snapshot = {
          state: refreshed.state,
          backend: 'os-keychain',
          platform: process.platform,
          keyCount: refreshed.keyCount,
          reason: refreshed.reason
        };
      }
    } catch (error) {
      snapshot = {
        state: 'unavailable',
        backend: 'os-keychain',
        platform: process.platform,
        keyCount: 0,
        reason: error instanceof VaultError ? error.code : 'host_key_storage_failed'
      };
    }
    this.vaultSnapshot = snapshot;
  }

  /* ---------------------------------------------------------------------- */
  /* Lifecycle                                                               */
  /* ---------------------------------------------------------------------- */

  focus(): void {
    const window = this.window;
    if (window === null || window.isDestroyed()) return;
    if (process.platform === 'darwin') app.show();
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

  show(): void {
    this.focus();
  }

  onAllWindowsClosed(): void {
    // No background service survives the last window on any platform: with a
    // tray the window is hidden rather than closed, so reaching this event
    // means the user really closed the UI.
    if (!this.quitting) this.requestQuit('window-closed');
  }

  onBeforeQuit(event: ElectronEvent): void {
    if (this.shutdownComplete) return;
    event.preventDefault();
    if (!this.quitting) {
      void this.shutdown('before-quit');
    }
  }

  requestQuit(reason: string): void {
    if (this.quitting) return;
    this.quitting = true;
    this.log('quit_requested', reason);
    const window = this.window;
    if (window !== null && !window.isDestroyed()) window.hide();
    void this.shutdown(reason);
  }

  private async shutdown(reason: string): Promise<void> {
    if (this.shutdownPromise !== null) return this.shutdownPromise;
    this.quitting = true;
    this.log('shutdown_begin', reason);
    this.shutdownPromise = (async () => {
      const watchdog = setTimeout(() => {
        this.log('shutdown_watchdog');
        this.exitCode = 1;
        app.exit(1);
      }, DRAIN_TIMEOUT_MS + 10_000);
      watchdog.unref?.();

      let clean = true;
      if (this.supervisor !== null) {
        const report: BackendExitReport = await this.supervisor.drain().catch(() => ({
          clean: false,
          code: null,
          signal: null
        }));
        clean = report.clean;
        if (!report.clean) this.exitCode = 1;
      }
      if (this.control !== null) {
        await this.control.close().catch(() => undefined);
        this.control = null;
      }
      this.publishStatus();
      await this.statusWriteChain.catch(() => undefined);
      this.shutdownComplete = true;
      this.log('shutdown_complete', clean ? 'clean' : 'unclean');
      if (this.relaunchRequested) app.relaunch();
      app.exit(this.exitCode);
    })();
    return this.shutdownPromise;
  }

  /* ---------------------------------------------------------------------- */
  /* Helpers                                                                 */
  /* ---------------------------------------------------------------------- */

  private requireLayout(): DesktopLayout {
    if (this.layout === null) throw new Error('desktop_layout_missing');
    return this.layout;
  }

  private requireConfig(): PreparedDesktopConfig {
    if (this.config === null) throw new Error('desktop_config_missing');
    return this.config;
  }

  private log(event: string, detail?: string): void {
    // Fixed event names and machine codes only: no payloads, paths or keys.
    console.log(`[desktop-host] ${event}${detail === undefined ? '' : ` ${detail}`}`);
  }
}

function isPickFilesOptions(value: unknown): value is PickFilesOptions {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (record['multiple'] !== undefined && typeof record['multiple'] !== 'boolean') return false;
  const accept = record['accept'];
  if (accept !== undefined) {
    if (!Array.isArray(accept) || accept.length > 16) return false;
    for (const entry of accept) {
      if (typeof entry !== 'string' || !/^[A-Za-z0-9]{1,10}$/u.test(entry)) return false;
    }
  }
  return true;
}

function normalizeAccept(accept: string[] | undefined): string[] {
  if (accept === undefined) return [];
  return accept.filter((entry) => /^[A-Za-z0-9]{1,10}$/u.test(entry)).slice(0, 16);
}

const MEDIA_TYPES: Readonly<Record<string, string>> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
  '.csv': 'text/csv',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};

function mediaTypeFor(path: string): string | null {
  return MEDIA_TYPES[extname(path).toLowerCase()] ?? null;
}

/** Opaque-origin failure page; values are fixed error codes and messages. */
function fatalPageUrl(code: string, message: string): string {
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>KeeCo 启动失败</title>
<style>
  :root { color-scheme: dark }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0f1115; color: #e6e8eb;
    font: 15px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif }
  main { max-width: 520px; padding: 32px }
  h1 { font-size: 20px; margin: 0 0 12px }
  code { background: #1b1f27; padding: 2px 6px; border-radius: 4px; color: #8ad4c8 }
  p { color: #aab1bd }
</style>
</head>
<body><main>
<h1>KeeCo 本地服务未能启动</h1>
<p>${escapeHtml(message)}</p>
<p>错误代码：<code>${escapeHtml(code)}</code></p>
<p>请退出后重试。若问题持续，请查看数据目录下的 <code>logs/backend.log</code>。</p>
</main></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// Bootstrap last: class declarations above must be initialized before the
// single-instance lock decides whether to construct the host.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const host = new DesktopHost(launchArgs);
  app.on('second-instance', () => host.focus());
  app.on('activate', () => host.show());
  app.on('window-all-closed', () => host.onAllWindowsClosed());
  app.on('before-quit', (event) => host.onBeforeQuit(event));
  process.on('SIGTERM', () => host.requestQuit('sigterm'));
  process.on('SIGINT', () => host.requestQuit('sigint'));
  void host.start();
}

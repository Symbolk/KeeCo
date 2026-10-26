import { BrowserWindow, screen } from 'electron';
import {
  desktopCompanionCommandSchema,
  type DesktopCompanionPreferences,
  type DesktopCompanionState
} from '@keeco/contracts';
import { companionAnchor, companionBounds, COMPANION_SMALL } from './companion-window-geometry.js';
import { HOST_IPC } from './protocol.js';

/** Presentation only. This window shares the main renderer's authenticated backend. */
export class CompanionWindow {
  window: BrowserWindow | null = null;
  private expanded = false;
  private disposed = false;
  private placementRevision = 0;
  private moved?: ReturnType<typeof setTimeout>;
  private writes = Promise.resolve();
  constructor(
    private prefs: DesktopCompanionPreferences,
    private readonly options: {
      origin: string;
      preload: string;
      save(prefs: DesktopCompanionPreferences): Promise<void>;
      changed(state: DesktopCompanionState): void;
      open(route: string): void;
      failed(): void;
    }
  ) {
    screen.on('display-removed', this.reposition);
    screen.on('display-metrics-changed', this.reposition);
  }
  snapshot(): DesktopCompanionState {
    return { enabled: this.prefs.enabled, quiet: this.prefs.quiet, expanded: this.expanded };
  }
  private publish() {
    const state = this.snapshot();
    this.window?.webContents.send(HOST_IPC.companionChanged, state);
    this.options.changed(state);
  }
  private persist(patch: Partial<DesktopCompanionPreferences>) {
    const write = this.writes
      .catch(() => {})
      .then(async () => {
        const next = { ...this.prefs, ...patch };
        await this.options.save(next);
        this.prefs = next;
      });
    this.writes = write;
    return write;
  }
  private area() {
    return this.prefs.anchor
      ? screen.getDisplayNearestPoint(this.prefs.anchor).workArea
      : screen.getPrimaryDisplay().workArea;
  }
  private reposition = () => {
    this.placementRevision++;
    if (this.moved) clearTimeout(this.moved);
    if (this.disposed || !this.window || this.window.isDestroyed()) return;
    const area = this.area();
    const anchor = this.prefs.anchor ?? {
      x: area.x + area.width - COMPANION_SMALL.width,
      y: area.y + area.height - 180
    };
    const next = companionBounds(anchor, area, this.expanded);
    const current = this.window.getBounds();
    if (
      current.x !== next.x ||
      current.y !== next.y ||
      current.width !== next.width ||
      current.height !== next.height
    )
      this.window.setBounds(next, false);
  };
  async start() {
    if (this.prefs.enabled) await this.show();
  }
  private async show() {
    if (this.disposed) return;
    if (!this.window || this.window.isDestroyed()) {
      const window = new BrowserWindow({
        ...COMPANION_SMALL,
        show: false,
        frame: false,
        transparent: true,
        // KeeCo clamps this frameless accessory to the display's work area itself.
        // Bypass AppKit's additional frame constraint, which otherwise relocates it
        // after setBounds (for example beside the Stage Manager strip).
        ...(process.platform === 'darwin'
          ? { type: 'panel', hiddenInMissionControl: true, enableLargerThanScreen: true }
          : {}),
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: false,
        maximizable: false,
        fullscreenable: false,
        hasShadow: false,
        title: '扣嗒',
        webPreferences: {
          preload: this.options.preload,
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
      window.on('close', (event) => {
        if (this.disposed) return;
        event.preventDefault();
        void this.command({ action: 'hide' }).catch(this.options.failed);
      });
      // macOS/Windows emit will-move only for native user drags. A programmatic
      // setBounds can emit move asynchronously, after a synchronous guard resets.
      // Feeding those notifications back into positioning causes repeated snapping.
      window.on('will-move', () => {
        if (this.disposed) return;
        const revision = ++this.placementRevision;
        if (this.moved) clearTimeout(this.moved);
        this.moved = setTimeout(() => {
          if (this.disposed || window.isDestroyed() || revision !== this.placementRevision) return;
          const bounds = window.getBounds();
          const area = screen.getDisplayMatching(bounds).workArea;
          void this.persist({ anchor: companionAnchor(bounds, area) })
            .then(() => {
              // A newer drag or expand/collapse takes precedence over a slow save.
              if (revision === this.placementRevision) this.reposition();
            })
            .catch(this.options.failed);
        }, 300);
      });
      window.webContents.on('render-process-gone', () => {
        window.hide();
        this.options.failed();
      });
      // Internal full-page navigation belongs to the main window; this surface stays compact.
      window.webContents.on('will-navigate', (event, url) => {
        if (url !== `${this.options.origin}/companion-widget`) event.preventDefault();
      });
      this.reposition();
      await window.loadURL(`${this.options.origin}/companion-widget`);
    } else if (this.window.webContents.isCrashed()) {
      await this.window.loadURL(`${this.options.origin}/companion-widget`);
    }
    if (this.disposed || !this.prefs.enabled) return;
    this.reposition();
    this.window.showInactive();
    this.publish();
  }
  async command(value: unknown): Promise<DesktopCompanionState> {
    const command = desktopCompanionCommandSchema.parse(value);
    if (this.disposed) throw new Error('companion_window_closed');
    switch (command.action) {
      case 'show':
        await this.persist({ enabled: true });
        await this.show();
        break;
      case 'hide':
        await this.persist({ enabled: false });
        this.expanded = false;
        this.window?.hide();
        this.reposition();
        break;
      case 'quiet':
        await this.persist({ quiet: command.value });
        break;
      case 'expand':
        this.expanded = true;
        this.reposition();
        this.window?.show();
        this.window?.focus();
        break;
      case 'collapse':
        this.expanded = false;
        this.reposition();
        break;
      case 'open':
        this.options.open(command.route);
        break;
      case 'move': {
        const bounds = this.window?.getBounds();
        if (!bounds) break;
        const area = screen.getDisplayMatching(bounds).workArea;
        const anchor = companionAnchor(bounds, area);
        if (command.direction === 'left') anchor.x = area.x;
        if (command.direction === 'right') anchor.x = area.x + area.width - COMPANION_SMALL.width;
        if (command.direction === 'up') anchor.y -= 32;
        if (command.direction === 'down') anchor.y += 32;
        await this.persist({ anchor });
        this.reposition();
        break;
      }
    }
    this.publish();
    return this.snapshot();
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.moved) clearTimeout(this.moved);
    screen.removeListener('display-removed', this.reposition);
    screen.removeListener('display-metrics-changed', this.reposition);
    this.window?.destroy();
    this.window = null;
  }
}

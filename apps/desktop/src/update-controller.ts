import type { AppUpdater, UpdateInfo } from 'electron-updater';
import type { DesktopUpdateSnapshot } from './protocol.js';
import type { ManualRelease, ManualUpdatePort } from './manual-update.js';

export type UpdatePort = Pick<
  AppUpdater,
  'on' | 'checkForUpdates' | 'downloadUpdate' | 'quitAndInstall'
>;

/** Host-owned state; the renderer can request actions, never supply a URL or path. */
export class DesktopUpdateController {
  private state: DesktopUpdateSnapshot;
  private busy = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;
  private manualRelease: ManualRelease | null = null;

  constructor(
    currentVersion: string,
    private readonly updater: UpdatePort | null,
    private readonly changed: (state: DesktopUpdateSnapshot) => void,
    private readonly prepareInstall: () => Promise<void>,
    private readonly recoverInstall: () => Promise<void>,
    disabledReason: string | null = null,
    private readonly manual: ManualUpdatePort | null = null
  ) {
    this.state = {
      phase: updater || manual ? 'idle' : 'disabled',
      mode: manual ? 'manual' : 'automatic',
      currentVersion,
      version: null,
      percent: 0,
      error: manual ? null : disabledReason,
      retry: null
    };
    if (!updater) return;
    updater.on('update-available', (info: UpdateInfo) =>
      this.set({ phase: 'available', version: info.version, percent: 0 })
    );
    updater.on('update-not-available', () =>
      this.set({ phase: 'idle', version: null, percent: 0 })
    );
    updater.on('download-progress', (info) =>
      this.set({
        phase: 'downloading',
        percent: Math.max(0, Math.min(100, Number.isFinite(info.percent) ? info.percent : 0))
      })
    );
    updater.on('update-downloaded', (info) =>
      this.set({ phase: 'downloaded', version: info.version, percent: 100 })
    );
    // Operational promises handle errors; this listener also prevents EventEmitter's
    // unhandled error behavior, including asynchronous native installer failures.
    updater.on('error', () => {
      if (this.state.phase === 'installing') {
        void this.recoverInstall()
          .catch(() => undefined)
          .finally(() => this.fail('update_install_failed', 'install'));
      }
    });
  }

  snapshot(): DesktopUpdateSnapshot {
    return { ...this.state };
  }

  start(): void {
    if ((!this.updater && !this.manual) || this.timer || this.stopped) return;
    void this.check();
    this.timer = setInterval(
      () => {
        void this.check();
      },
      this.manual ? 30 * 60 * 1000 : 4 * 60 * 60 * 1000
    );
    this.timer.unref?.();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async check(): Promise<DesktopUpdateSnapshot> {
    if (
      (!this.updater && !this.manual) ||
      this.busy ||
      this.stopped ||
      ['downloaded', 'installing'].includes(this.state.phase) ||
      (this.state.phase === 'error' && this.state.retry !== 'check')
    )
      return this.snapshot();
    this.busy = true;
    this.set({ phase: 'checking', error: null, retry: null });
    try {
      if (this.manual) {
        this.manualRelease = await this.manual.check(this.state.currentVersion);
        this.set({
          phase: this.manualRelease ? 'available' : 'idle',
          version: this.manualRelease?.version ?? null,
          percent: 0
        });
      } else {
        await this.updater!.checkForUpdates();
      }
    } catch {
      this.fail('update_check_failed', 'check');
    } finally {
      this.busy = false;
    }
    return this.snapshot();
  }

  async download(): Promise<DesktopUpdateSnapshot> {
    if (
      (!this.updater && !this.manual) ||
      this.busy ||
      this.stopped ||
      !(
        this.state.phase === 'available' ||
        (this.state.phase === 'error' && this.state.retry === 'download')
      )
    )
      return this.snapshot();
    this.busy = true;
    this.set({ phase: 'downloading', percent: 0, error: null, retry: null });
    try {
      if (this.manual) {
        if (!this.manualRelease) throw new Error('update_unavailable');
        await this.manual.open(this.manualRelease.url);
        this.set({ phase: 'available', percent: 0 });
      } else {
        await this.updater!.downloadUpdate();
      }
    } catch {
      this.fail('update_download_failed', 'download');
    } finally {
      this.busy = false;
    }
    return this.snapshot();
  }

  async install(): Promise<DesktopUpdateSnapshot> {
    if (
      !this.updater ||
      this.busy ||
      this.stopped ||
      !(
        this.state.phase === 'downloaded' ||
        (this.state.phase === 'error' && this.state.retry === 'install')
      )
    )
      return this.snapshot();
    this.busy = true;
    this.set({ phase: 'installing', error: null, retry: null });
    try {
      await this.prepareInstall();
      this.updater.quitAndInstall(false, true);
    } catch {
      await this.recoverInstall().catch(() => undefined);
      this.fail('update_install_failed', 'install');
    } finally {
      this.busy = false;
    }
    return this.snapshot();
  }

  private fail(error: string, retry: 'check' | 'download' | 'install'): void {
    this.set({ phase: 'error', error, retry });
  }
  private set(patch: Partial<DesktopUpdateSnapshot>): void {
    this.state = { ...this.state, ...patch };
    this.changed(this.snapshot());
  }
}

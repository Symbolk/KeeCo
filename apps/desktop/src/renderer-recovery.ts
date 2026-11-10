/** Host-only recovery decisions. A reload never creates a second backend. */
export type RendererRecoveryAction =
  { kind: 'ignore' } | { kind: 'reload'; delayMs: number } | { kind: 'restart' } | { kind: 'stop' };

export const RENDERER_RECOVERY_RESET_MS = 60_000;
export const RENDERER_RESTART_COOLDOWN_MS = 5 * 60_000;
export const RENDERER_EXIT_CONFIRM_MS = 1_000;

export interface RendererExitSnapshot {
  currentWindow: boolean;
  destroyed: boolean;
  quitting: boolean;
  navigation: number;
  loading: boolean;
  processId: number;
}

/** A clean exit is ambiguous during navigation. Confirm absence after teardown;
 * return the same guard for the eventual reload/restart, which may be delayed. */
export function confirmMissingRenderer(
  snapshot: () => RendererExitSnapshot,
  confirmed: (stillMissing: () => boolean) => void
): () => void {
  let initial: RendererExitSnapshot;
  try {
    initial = snapshot();
  } catch {
    return () => {};
  }
  if (!initial.currentWindow || initial.destroyed || initial.quitting) return () => {};
  const navigation = initial.navigation;
  let canceled = false;
  const stillMissing = () => {
    if (canceled) return false;
    try {
      const current = snapshot();
      return (
        current.currentWindow &&
        !current.destroyed &&
        !current.quitting &&
        current.navigation === navigation &&
        !current.loading &&
        current.processId === 0
      );
    } catch {
      // Window teardown can invalidate webContents between property reads.
      return false;
    }
  };
  const timer = setTimeout(() => {
    if (stillMissing()) confirmed(stillMissing);
  }, RENDERER_EXIT_CONFIRM_MS);
  return () => {
    canceled = true;
    clearTimeout(timer);
  };
}

export class RendererRecoveryPolicy {
  private failures = 0;
  private lastFailure: number | undefined;
  private escalated = false;

  constructor(
    private lastRestart: number | null,
    private readonly now = Date.now
  ) {}

  onFailure(reason: string): RendererRecoveryAction {
    if (reason === 'clean-exit') return { kind: 'ignore' };
    if (this.escalated) return { kind: 'ignore' };
    const now = this.now();
    if (this.lastFailure === undefined || now - this.lastFailure >= RENDERER_RECOVERY_RESET_MS)
      this.failures = 0;
    this.lastFailure = now;
    const delays = [250, 1000, 3000];
    const delayMs = delays[this.failures++];
    if (reason !== 'launch-failed' && delayMs !== undefined) return { kind: 'reload', delayMs };
    this.escalated = true;
    // Unknown/unreadable recovery state fails closed; do not risk a restart loop.
    if (
      this.lastRestart === null ||
      (this.lastRestart > 0 && now - this.lastRestart < RENDERER_RESTART_COOLDOWN_MS)
    )
      return { kind: 'stop' };
    this.lastRestart = now;
    return { kind: 'restart' };
  }
}

export function recoveryTimestamp(value: unknown): number | null {
  if (typeof value !== 'object' || value === null) return null;
  const time = (value as { lastRestartAt?: unknown }).lastRestartAt;
  return typeof time === 'number' && Number.isSafeInteger(time) && time > 0 ? time : null;
}

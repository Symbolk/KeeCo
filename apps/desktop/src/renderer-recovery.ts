/** Host-only recovery decisions. A reload never creates a second backend. */
export type RendererRecoveryAction =
  { kind: 'ignore' } | { kind: 'reload'; delayMs: number } | { kind: 'restart' } | { kind: 'stop' };

export const RENDERER_RECOVERY_RESET_MS = 60_000;
export const RENDERER_RESTART_COOLDOWN_MS = 5 * 60_000;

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

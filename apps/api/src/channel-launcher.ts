import {
  ChannelError,
  type OutboundRunCompletion,
  type RunLaunchRequest,
  type RunLauncher,
  type RunOutcome,
  type RunOutcomeReader
} from '@keeco/channels';
import {
  isTerminalOuter,
  isWaitingStatus,
  type CollaborationService,
  type OuterStatus
} from '@keeco/collaboration';

/**
 * P19 batch 45 — the channel run launcher (P12 wiring completion): a faithful
 * port of the legacy CollaborationChannelDriver
 * (`internal/modules/orchestration/service/collaboration_channel_driver.go`)
 * adapted to the migrated collaboration lifecycle, plus the thin messaging
 * adapter (`messaging/integration/orchestration/runs.go`) folded in.
 *
 * Legacy semantics preserved:
 * - Drive launches ONLY a run that still awaits execution; provider event
 *   redelivery is the crash-recovery path, so admission launches every time
 *   and this side no-ops unless the run can still make progress. The legacy
 *   gate was `state == received`; the migrated submitRun drives admission
 *   synchronously through planning/queued to running, so the faithful
 *   new-repo gate is "not terminal, not waiting, not paused/interrupted".
 * - A duplicate in-process dispatch means this process is already driving the
 *   run — the second launch is a silent no-op (legacy execution-key
 *   collision), never a double completion.
 * - Completion fires exactly once per driven run, from the drive loop, with
 *   the projected terminal outcome (state + bounded failure code + answer on
 *   success outcomes).
 * - Outcome (the RunOutcomeReader port) projects the DURABLE state of an
 *   admitted run without launching anything; the run-completion reconciler
 *   calls it after a restart, when the original in-process callback is gone.
 *
 * Deliberate differences, both bounded and documented:
 * - The legacy executor drove the run to its next durable boundary in one
 *   call; the migrated inner engine advances exclusively through its own
 *   outbox (the single-flight execution pump), and the outer record converges
 *   through reconcile. The drive loop therefore polls reconcile until the
 *   outer run reaches a durable boundary (terminal or waiting) — pure state
 *   convergence, no work discovery (service.ts reconciler contract).
 * - Ownership: the single-scope collaboration service binds every run to its
 *   scope tenant; an actor tenant mismatch fails closed instead of the legacy
 *   GetRunOwned lookup, which is unavailable at this scope.
 */

export interface ChannelRunLauncherOptions {
  collaboration: CollaborationService;
  /** Drive-loop poll interval; the pump tick is the execution floor. */
  pollIntervalMs?: number;
  /** Sleep injection for deterministic tests. */
  sleep?: (ms: number) => Promise<void>;
}

/** States that end the drive loop without a reply decision of their own. */
function driveSettled(status: OuterStatus): boolean {
  return (
    isTerminalOuter(status) ||
    isWaitingStatus(status) ||
    status === 'paused' ||
    status === 'interrupted'
  );
}

export class ChannelRunLauncher implements RunLauncher, RunOutcomeReader {
  private readonly collaboration: CollaborationService;
  private readonly pollIntervalMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  /** In-process drive dedupe: the legacy dispatcher execution-key collision. */
  private readonly driving = new Set<string>();

  constructor(options: ChannelRunLauncherOptions) {
    if (!options.collaboration) {
      throw new ChannelError('channel_unavailable', 'messaging: channel is unavailable');
    }
    this.collaboration = options.collaboration;
    this.pollIntervalMs =
      options.pollIntervalMs && options.pollIntervalMs > 0 ? options.pollIntervalMs : 250;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /**
   * Legacy Drive: launch the admitted run when it still awaits execution.
   * Validation and ownership failures reject (the inbound plane logs them,
   * never surfaces them to the webhook); an already-settled or already-driven
   * run is a silent no-op.
   */
  async launch(request: RunLaunchRequest, completion: OutboundRunCompletion): Promise<void> {
    const collaborationId = request.collaborationId.trim();
    const runId = request.runId.trim();
    const tenantId = request.actor.tenantId.trim();
    if (collaborationId === '' || runId === '' || tenantId === '') {
      throw new ChannelError('channel_invalid', 'messaging: run request is invalid');
    }
    const run = await this.collaboration.getOuterRun(runId);
    if (!run) {
      throw new ChannelError('channel_unavailable', 'messaging: channel run is unavailable');
    }
    if (run.tenantId !== tenantId) {
      // Single-scope service: a tenant mismatch means corruption, never reuse.
      throw new ChannelError(
        'channel_unavailable',
        'messaging: channel run is unavailable for the actor tenant'
      );
    }
    if (driveSettled(run.status) || this.driving.has(runId)) return;
    this.driving.add(runId);
    void this.drive(request, completion, runId).finally(() => {
      this.driving.delete(runId);
    });
  }

  /**
   * The background drive loop: converge one outer run against the inner
   * authority ledger until it reaches a durable boundary, then hand the
   * terminal outcome to the completion exactly once. Nothing in the loop is
   * process-durable: a crash simply stops polling, and the persisted
   * completion route (registered at admission) is the recovery guarantee.
   */
  private async drive(
    request: RunLaunchRequest,
    completion: OutboundRunCompletion,
    runId: string
  ): Promise<void> {
    let status: OuterStatus | null = null;
    for (;;) {
      const run = await this.collaboration.reconcile(runId);
      if (!run) return;
      status = run.status;
      if (driveSettled(status)) break;
      await this.sleep(this.pollIntervalMs);
    }
    const outcome = await this.projectOutcome(runId);
    if (!outcome) return;
    await completion.runFinished(request, outcome);
  }

  /**
   * Legacy Launcher.Outcome: the durable outcome projection for one admitted
   * run. Throws channel_unavailable for unknown runs so the reconciler
   * releases the route and retries (the legacy outcome_read_failed path).
   */
  async outcome(request: RunLaunchRequest): Promise<RunOutcome> {
    return this.projectOutcome(request.runId.trim());
  }

  private async projectOutcome(runId: string): Promise<RunOutcome> {
    if (runId === '') {
      throw new ChannelError('channel_invalid', 'messaging: run request is invalid');
    }
    const outcome = await this.collaboration.projectChannelOutcome(runId);
    if (!outcome) {
      throw new ChannelError('channel_unavailable', 'messaging: channel run is unavailable');
    }
    return outcome;
  }
}

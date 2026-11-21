/**
 * Connection supervisor (edge-cloud B batch, EC-03b 连接恢复) — the thin
 * client-side half of the connection lease protocol (2026-10-14 protocol §3).
 *
 * Host-neutral by construction: it owns ONLY the Bound↔Reachable edge of the
 * node connection state machine — renewing the short server lease while the
 * channel works, reporting `bound` with a reason while it does not, and
 * emitting one `reconnected` transition when the lease is confirmed again so
 * the host can schedule a sync reconnect. Pairing, revocation and capability
 * facts stay with their owners (identity port / authority ledgers); the
 * supervisor never infers "revoked" from a refused lease — a negative server
 * answer is surfaced as `not-leased`, and only the authority names the cause.
 *
 * Time is injected: the host calls `tick()` from its own loop (Electron main,
 * mobile timer, test loop); no timers or threads are owned here. At most one
 * lease call is in flight; ticks faster than `renewIntervalMs` are throttled
 * to the last observation (mirroring the server's touch throttle).
 *
 * `false` from `lease` is a SERVER-ANSWERED negative, never fabricated
 * liveness; transport errors are `unreachable`. Sustained failure never
 * widens into a credential change — the token is re-read from the injected
 * reader on every attempt so a rotation takes effect without a rebuild.
 */

/** Structural slice of identity's DeviceTrustPort the supervisor needs. */
export interface ConnectionTransportPort {
  lease(input: { token: string; connectionId: string }): Promise<boolean>;
  release(connectionId: string): Promise<void>;
}

export type ConnectionPhase = 'bound' | 'reachable';

export type ConnectionStallReason =
  | 'never-leased'
  /** The server answered and declined the lease (auth/revocation is its call). */
  | 'not-leased'
  /** The transport threw — channel unreachable, nothing concluded. */
  | 'unreachable'
  /** The host closed the supervisor (Reachable → Bound, 宿主暂停). */
  | 'released';

export interface ConnectionObservation {
  readonly phase: ConnectionPhase;
  readonly connectionId: string;
  readonly leased: boolean;
  readonly lastConfirmedAt: number | null;
  readonly attempts: number;
  readonly stallReason: ConnectionStallReason | null;
}

export interface ConnectionSupervisorOptions {
  readonly transport: ConnectionTransportPort;
  readonly connectionId: string;
  /** Re-read every attempt so credential rotation applies without a rebuild. */
  readonly readToken: () => string | null;
  /** Comfortably under the server's 45 s lease TTL (default 30 s). */
  readonly renewIntervalMs?: number;
  /** Fired once per recovery: a confirmed lease after at least one failure. */
  readonly onReconnected?: (observation: ConnectionObservation) => void;
  readonly now?: () => number;
}

interface SupervisorState {
  phase: ConnectionPhase;
  leased: boolean;
  lastConfirmedAt: number | null;
  attempts: number;
  stallReason: ConnectionStallReason | null;
  lastAttemptAt: number | null;
  closed: boolean;
}

export class ConnectionSupervisor {
  private readonly renewIntervalMs: number;
  private readonly now: () => number;
  private state: SupervisorState;
  private pending: Promise<ConnectionObservation> | null = null;

  constructor(private readonly options: ConnectionSupervisorOptions) {
    this.renewIntervalMs = options.renewIntervalMs ?? 30_000;
    this.now = options.now ?? (() => Date.now());
    this.state = {
      phase: 'bound',
      leased: false,
      lastConfirmedAt: null,
      attempts: 0,
      stallReason: 'never-leased',
      lastAttemptAt: null,
      closed: false
    };
  }

  /** Last known observation without touching the transport. */
  observe(): ConnectionObservation {
    return {
      phase: this.state.phase,
      connectionId: this.options.connectionId,
      leased: this.state.leased,
      lastConfirmedAt: this.state.lastConfirmedAt,
      attempts: this.state.attempts,
      stallReason: this.state.stallReason
    };
  }

  /**
   * One renewal attempt if the interval elapsed. Returns the observation
   * after the attempt (or the throttled last one). Never throws: transport
   * failures become `unreachable` observations.
   */
  async tick(): Promise<ConnectionObservation> {
    if (this.state.closed) return this.observe();
    if (this.pending) return this.pending;
    const now = this.now();
    if (
      this.state.lastAttemptAt !== null &&
      now - this.state.lastAttemptAt < this.renewIntervalMs
    ) {
      return this.observe();
    }
    this.state.lastAttemptAt = now;
    this.pending = this.renew(now).finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  private async renew(now: number): Promise<ConnectionObservation> {
    try {
      const token = this.options.readToken();
      if (token === null) {
        this.recordFailure('not-leased');
      } else {
        const leased = await this.options.transport.lease({
          token,
          connectionId: this.options.connectionId
        });
        if (this.state.closed) {
          // A lease can complete after close released it. Retire that late lease too.
          if (leased) await this.options.transport.release(this.options.connectionId);
          return this.observe();
        }
        if (leased) this.recordSuccess(now);
        else this.recordFailure('not-leased');
      }
    } catch {
      // The channel failed — nothing is concluded about the credential.
      if (!this.state.closed) this.recordFailure('unreachable');
    }
    return this.observe();
  }

  /**
   * Releases the lease (best effort) and freezes the supervisor at `bound`.
   * Per protocol §3 a paused host returns to Bound — offline never revokes.
   */
  async close(): Promise<ConnectionObservation> {
    if (this.state.closed) return this.observe();
    this.state = {
      ...this.state,
      closed: true,
      phase: 'bound',
      leased: false,
      stallReason: 'released'
    };
    try {
      await this.options.transport.release(this.options.connectionId);
    } catch {
      // Release is best-effort; the server lease expires on its own.
    }
    return this.observe();
  }

  private recordSuccess(now: number): void {
    // A recovery is a confirmation that follows at least one failed attempt
    // — the initial connect is not a reconnection.
    const recovering = this.state.attempts > 0;
    this.state = {
      ...this.state,
      phase: 'reachable',
      leased: true,
      lastConfirmedAt: now,
      stallReason: null,
      attempts: 0
    };
    if (recovering && this.options.onReconnected) {
      this.options.onReconnected(this.observe());
    }
  }

  private recordFailure(reason: ConnectionStallReason): void {
    this.state = {
      ...this.state,
      phase: 'bound',
      leased: false,
      stallReason: reason,
      attempts: this.state.attempts + 1
    };
  }
}

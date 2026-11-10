/**
 * Scopes and in-flight call leases (handoff C06).
 *
 * Visibility and registration ownership use the local scope primitives from
 * ./runtime/scope.ts — `createScope`, parent binding, scope-carrier dispatch
 * — never a parallel scoped registry. Admission and in-flight accounting
 * live here so a generation can close admission synchronously, wait for
 * accepted work, and classify whatever did not finish by the deadline instead
 * of pretending a settled Promise race means the underlying work exited.
 */

import { randomUUID } from './runtime/values.js';
import {
  createScope,
  scopeChainOf,
  scopeParentOf,
  type ScopeHandle,
  type ScopeKey
} from './runtime/scope.js';
import type { Context } from '@keeco/cordis';

/** Opaque lease identity; one per accepted call, released exactly once. */
export interface ExecutionLeaseToken {
  readonly value: string;
}

/** Why a drain ended the way it did (C06.10). */
export type DrainOutcome = 'drained' | 'cancelled' | 'external-unknown' | 'release-failed';

export interface DrainReport {
  readonly outcome: DrainOutcome;
  readonly inFlightAtDeadline: number;
  readonly cancelledLeases: readonly string[];
  readonly unknownLeases: readonly string[];
  readonly releaseFailures: readonly { lease: string; reason: string }[];
  readonly deadlineExceeded: boolean;
}

/**
 * Admission + in-flight accounting for one generation. `close()` is
 * synchronous: after it returns, no new lease can be acquired (I-08), while
 * already-accepted leases keep a defined completion or cancellation path.
 */
export class GenerationAdmission {
  private closed = false;
  private inFlight = 0;
  private readonly idleWaiters: (() => void)[] = [];

  get isClosed(): boolean {
    return this.closed;
  }

  get inFlightCount(): number {
    return this.inFlight;
  }

  /** Synchronous admission check AND increment; callers must release on leave. */
  tryEnter(): boolean {
    if (this.closed) return false;
    this.inFlight += 1;
    return true;
  }

  leave(): void {
    if (this.inFlight === 0) return;
    this.inFlight -= 1;
    if (this.inFlight === 0) {
      const waiters = this.idleWaiters.splice(0);
      for (const waiter of waiters) waiter();
    }
  }

  /** Close admission synchronously; new acquisitions are refused from here on. */
  close(): void {
    this.closed = true;
  }

  /** Resolves when in-flight reaches zero; never rejects. */
  waitIdle(): Promise<void> {
    if (this.inFlight === 0) return Promise.resolve();
    return new Promise((resolve) => {
      this.idleWaiters.push(resolve);
    });
  }
}

/** Facts a lease freezes at acquisition time (C06.5). */
export interface ExecutionLeaseFacts {
  readonly generationId: string;
  readonly publicationId: string;
  readonly bindingId: string;
  readonly kind: 'tool' | 'model' | 'agent' | 'background';
}

/** One accepted in-flight call (C06.6, C06.7). */
export class ExecutionLease {
  readonly token: ExecutionLeaseToken;
  readonly facts: ExecutionLeaseFacts;
  private releaseState: 'held' | 'releasing' | 'released' = 'held';
  private releasePromise: Promise<void> | undefined;
  /** Drain cancels through this controller; the caller composes run signals. */
  readonly cancellation = new AbortController();
  /** Optional commit hook covering necessary result persistence (C06.6). */
  private readonly onRelease: (() => Promise<void>) | undefined;

  constructor(facts: ExecutionLeaseFacts, onRelease?: () => Promise<void>) {
    this.token = { value: randomUUID() };
    this.facts = facts;
    this.onRelease = onRelease;
  }

  get isReleased(): boolean {
    return this.releaseState === 'released';
  }

  /** Idempotent release; repeated calls share the same completion (C06.7). */
  release(): Promise<void> {
    if (this.releasePromise) return this.releasePromise;
    if (this.releaseState === 'released') return Promise.resolve();
    this.releaseState = 'releasing';
    this.releasePromise = (async () => {
      this.releaseState = 'released';
      try {
        await this.onRelease?.();
      } finally {
        this.releaseState = 'released';
      }
    })();
    return this.releasePromise;
  }
}

/** Drain policy knobs (C06.8—C06.10). */
export interface DrainOptions {
  readonly reason: string;
  readonly deadlineMs: number;
  /** Grace period after aborting before classifying leases as unknown. */
  readonly cancelGraceMs?: number;
}

/**
 * Per-generation drain controller: close admission first, wait for accepted
 * leases, cancel through each lease's controller, then classify. Nothing here
 * can force-terminate same-process code — the classification tells the truth
 * about what could not be confirmed exited (I-09, C06.9).
 */
export class DrainController {
  private readonly leases = new Map<string, ExecutionLease>();

  constructor(private readonly admission: GenerationAdmission) {}

  /** Register an already-admitted lease for drain accounting. */
  track(lease: ExecutionLease): void {
    this.leases.set(lease.token.value, lease);
  }

  /** Stop tracking once released; keeps the map bounded. */
  untrack(lease: ExecutionLease): void {
    if (lease.isReleased) this.leases.delete(lease.token.value);
  }

  async drain(options: DrainOptions): Promise<DrainReport> {
    // 1. Close admission synchronously BEFORE any waiting (C06.8).
    this.admission.close();
    // 2. Wait for accepted leases until the deadline.
    const deadline = Date.now() + options.deadlineMs;
    while (this.admission.inFlightCount > 0 && Date.now() < deadline) {
      await Promise.race([this.admission.waitIdle(), delay(Math.min(deadline - Date.now(), 100))]);
    }
    const deadlineExceeded = this.admission.inFlightCount > 0;
    const cancelled: string[] = [];
    const unknown: string[] = [];
    const failures: { lease: string; reason: string }[] = [];
    if (deadlineExceeded) {
      // 3. Cancel what is still held; a cooperative implementation settles.
      for (const lease of this.heldLeases()) lease.cancellation.abort();
      const grace = options.cancelGraceMs ?? 5_000;
      const graceDeadline = Date.now() + grace;
      while (this.admission.inFlightCount > 0 && Date.now() < graceDeadline) {
        await delay(Math.min(graceDeadline - Date.now(), 100));
      }
    }
    for (const lease of [...this.leases.values()]) {
      if (lease.isReleased) {
        cancelled.push(lease.token.value);
        this.leases.delete(lease.token.value);
        continue;
      }
      unknown.push(lease.token.value);
    }
    const outcome: DrainOutcome =
      failures.length > 0
        ? 'release-failed'
        : unknown.length > 0
          ? 'external-unknown'
          : cancelled.length > 0
            ? 'cancelled'
            : 'drained';
    return {
      outcome,
      inFlightAtDeadline: deadlineExceeded ? this.admission.inFlightCount : 0,
      cancelledLeases: cancelled,
      unknownLeases: unknown,
      releaseFailures: failures,
      deadlineExceeded
    };
  }

  private heldLeases(): ExecutionLease[] {
    return [...this.leases.values()].filter((lease) => !lease.isReleased);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** What one database identity maps to inside the process (C 5.1). */
export interface ScopeIdentity {
  readonly kind: 'generation' | 'installation' | 'session' | 'run' | 'call';
  readonly id: string;
}

/**
 * In-process, opaque mapping between persistence identities and scope
 * keys. Scope keys are never serialized, never persisted, and never used as
 * security identities; this map exists so diagnostics can describe which
 * chain a context belongs to (C06.4 — identical strings are not identical
 * scopes).
 */
export class ScopeIdentityMap {
  private readonly byKey = new WeakMap<ScopeKey, ScopeIdentity>();
  private readonly byId = new Map<string, ScopeKey>();

  /** Remove one identity mapping (scope disposal). */
  drop(identity: ScopeIdentity): void {
    this.byId.delete(`${identity.kind}:${identity.id}`);
  }

  register(key: ScopeKey, identity: ScopeIdentity): void {
    this.byKey.set(key, identity);
    this.byId.set(`${identity.kind}:${identity.id}`, key);
  }

  identify(key: ScopeKey): ScopeIdentity | undefined {
    return this.byKey.get(key);
  }

  keyOf(identity: ScopeIdentity): ScopeKey | undefined {
    return this.byId.get(`${identity.kind}:${identity.id}`);
  }

  /** Human-readable chain for sanitized diagnostics; never the key itself. */
  describe(key: ScopeKey): string {
    return scopeChainOf(key)
      .map((k) => {
        const identity = this.byKey.get(k);
        return identity ? `${identity.kind}:${identity.id}` : '(anonymous)';
      })
      .join(' < ');
  }
}

/** A scope plus its registration bookkeeping (C06.3). */
export interface OwnedScope {
  readonly scope: ScopeHandle;
  readonly key: ScopeKey;
  /** Dispose awaits async inertia; repeated calls share one result (C06.11). */
  dispose(): Promise<void>;
}

/**
 * Mint a scope owned by the calling context's Fiber. Registrations made
 * through `scope.ctx` are owned by that Fiber and withdrawn with it — never
 * register scope-owned work from a root service context (C06.3). The local
 * `createScope` performs the parent binding itself, so minting must not
 * pre-bind the key (a second bind throws by design).
 */
export function mintScope(
  ctx: Context,
  parent: ScopeKey | undefined,
  identity: ScopeIdentity,
  identities: ScopeIdentityMap
): OwnedScope {
  const key: ScopeKey = {};
  const scope = createScope(ctx, key, ...(parent !== undefined ? [{ parent }] : []));
  identities.register(key, identity);
  let disposing: Promise<void> | undefined;
  return {
    scope,
    key,
    dispose: () =>
      (disposing ??= (async () => {
        await scope.dispose();
        identities.drop(identity);
      })())
  };
}

/** Expose parent lookup for diagnostics. */
export { scopeParentOf };

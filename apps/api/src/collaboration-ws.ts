import type { FastifyInstance } from 'fastify';
import '@fastify/websocket';
import type { WebSocket } from 'ws';
import type { MonitorService } from '@keeco/monitor';
import { newEntityId } from '@keeco/ids';
import type { CollaborationCompat } from './collaboration-compat.js';
import {
  legacyRoleAllowed,
  type LegacyCollaborationAction,
  type LegacyCollaborationEvent,
  type LegacyCollaborationHandle
} from './collaboration-compat.js';
// The pure legacy run-view projection moved to its own module so the compat
// translation can share it without importing the WS module. Re-exported here
// for existing consumers (collaboration-legacy.ts, suites).

export { toLegacyRunView } from './collaboration-legacy-view.js';
export type { LegacyOutputDelta } from './collaboration-legacy-view.js';

/**
 * Compatibility layer for the legacy frontend's two collaboration WebSockets
 * — US11 slice (b), the session-backed TRANSLATOR. Protocol inventory:
 * docs/migration/collaboration-ws-protocol.md; the frame validation rules
 * implemented here were read out of the legacy client transports
 * (src/client/shared/api/collaborationChannel.ts and collaborationRuntime.ts),
 * which silently drop anything malformed — so every frame we emit must satisfy
 * them exactly.
 *
 * Every collaborationId on the wire is an OPAQUE handle resolved through the
 * compat layer (`CollaborationCompat.resolve`): historical rows read through
 * their legacy tables (read-only — outer-run writes refuse honestly with the
 * retirement notice), translated handles project the unified Session and its
 * run ledger. The retired outer aggregate contributes no authority here: no
 * implicit-collaboration writer (the first turn mints a session under the
 * deterministic legacy dedup alias), no outer run ladder (run.start and
 * message.send become unified admission inputs; commands converge on the
 * session control surface), no entry-plan/plugin/office/waiting-input
 * negotiation (those branches refuse with retired codes). The legacy event
 * TYPE vocabulary passes through untranslated — translated handles emit
 * session event types, and legacy renderers show generic activity for
 * unknown types (residual fidelity note, KEECO-RUNTIME-STATUS.md).
 *
 * Authentication (S2): when identity is active, the app's upgrade arbiter
 * requires a valid session cookie and a same-origin Origin header before any
 * frame reaches this router, and hands the verified principal plus the raw
 * session token down on the raw request — runtime commands then act as the
 * session user. Without a database these endpoints are not registered (the
 * unified session surface is pool-gated); the trusted-local placeholder
 * author applies only when identity is inactive but the pool exists.
 *
 * Connection-lifetime revocation (P01/P06): a session that was valid at
 * upgrade can be revoked at any moment (logout, password change, TTL expiry,
 * account suspension). When `sessionRevalidation` is wired, every verified
 * connection runs a bounded background re-check (5s interval, 5s per-check
 * budget, worst case 10s to close an idle revoked socket) and every runtime
 * command is gated by a check that started after the command arrived; a
 * revoked session is closed 1008 and an unhealthy or hung check closes 1011
 * (fail closed). Without the hook connections keep the legacy ungated
 * semantics and no timers exist.
 */

const CHANNEL_PATH = '/api/self/v1/collaboration-channel';
const RUNTIME_PATH = '/api/self/v1/collaboration-runtime-channel';
export const RUNTIME_PROTOCOL = 'tlaic.collaboration-runtime.v1';
export const CHANNEL_PROTOCOL = 'tlaic.collaboration-channel.v1';
const HEARTBEAT_MS = 20_000;
/** Legacy transport constant: bounded outbound queue per connection. */
const OUTBOUND_LIMIT = 256;
/** Bytes ws may still buffer before we consider the consumer stalled. */
const BUFFERED_BYTES_LIMIT = 4 * 1024 * 1024;
/** Per-connection dedup window for command ids. */
const SEEN_COMMANDS_LIMIT = 1024;
const MAX_SUBSCRIPTIONS = 64;
const REPLAY_PAGE = 100;
const PROMPT_MAX_CHARS = 65_536;
/**
 * Session revalidation window (P01/P06). A live connection re-resolves its
 * session against the database every 5s, so idle sockets observe logout /
 * password-change revocation / TTL expiry / account suspension quickly; a
 * single check must settle within 5s — a hung identity store closes the
 * connection instead of holding it open. Worst case from revocation to a
 * closed idle socket is therefore interval + timeout = 10 seconds.
 */
export const SESSION_REVALIDATION_INTERVAL_MS = 5_000;
export const SESSION_REVALIDATION_TIMEOUT_MS = 5_000;
/**
 * Bounded serialized command queue: a connection may not have more than this
 * many commands waiting (the revalidation gate makes each one wait on a
 * database check, so an unbounded queue would let one socket monopolize the
 * chain). Overflow closes the connection with 1013; queued commands that
 * outlive their connection are dropped without executing.
 */
const MAX_PENDING_COMMANDS = 32;
/**
 * run.start keeps the legacy run-snapshot contract where a ledger run is
 * already claimable: after the admission input lands, the translator polls
 * the session's runs for at most this long before falling back to the honest
 * input receipt (the pump creates the run asynchronously; live pages take the
 * message.send receipt path immediately and never wait).
 */
const RUN_ACK_WAIT_ROUNDS = 15;
const RUN_ACK_WAIT_STEP_MS = 100;

const RUN_COMMANDS: Record<
  string,
  'cancel' | 'pause' | 'continue' | 'interrupt' | 'resume' | 'retry'
> = {
  'run.cancel': 'cancel',
  'run.pause': 'pause',
  'run.continue': 'continue',
  'run.interrupt': 'interrupt',
  'run.resume': 'resume',
  'run.retry': 'retry'
};

export interface SessionRevalidation {
  /**
   * Database-authoritative re-check of the upgrade's raw session token:
   * resolves true only while the session is live (not revoked, not expired,
   * user active). Throws on infrastructure failure — every throw fails the
   * connection closed (1011), never degrades to "assume valid".
   */
  validate: (token: string, contextId?: string) => Promise<boolean>;
  /** Background re-check cadence; defaults to SESSION_REVALIDATION_INTERVAL_MS. */
  intervalMs?: number;
  /** Single-check budget; a hang beyond it closes the socket (1011). */
  timeoutMs?: number;
}

export interface CollaborationWebSocketOptions {
  /** The session-backed translation layer — the ONE authority on handles. */
  compat: CollaborationCompat;
  monitor: MonitorService;
  /**
   * Non-blocking execution kick (R09): admitted inputs kick the app's
   * single-flight pump instead of dispatching inline, so a slow model never
   * stalls this connection's serialized command pipeline.
   */
  kickExecution: () => void;
  /** Deployment tenant for trusted-local (identity-inactive) connections. */
  tenantId: string;
  /** Deployment workspace fact paired with the authenticated tenant. */
  workspaceId?: string;
  /** Concurrent websocket connections across both endpoints; excess closed. */
  maxConnections?: number;
  /**
   * Present only when identity is active (wired by app.ts). Absent means no
   * session watches, no pre-command checks, exactly the legacy ungated
   * behavior.
   */
  sessionRevalidation?: SessionRevalidation;
}

interface RuntimeEnvelope {
  version: 1;
  kind: 'command' | 'ack' | 'event' | 'error';
  type: string;
  id: string;
  scope: 'connection' | 'collaboration';
  collaborationId?: string;
  runId?: string;
  sequence?: number;
  correlationId?: string;
  sentAt: string;
  occurredAt?: string;
  payload: unknown;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The subprotocol list a client offered, as offered on the wire. */
function offeredProtocols(header: unknown): string {
  if (Array.isArray(header)) return header.join(',');
  return text(header);
}

const nowIso = () => new Date().toISOString();

// ---------------------------------------------------------------------------
// Connection plumbing (unchanged from the pre-translation layer)
// ---------------------------------------------------------------------------

/** One live socket with heartbeat, bounded sends and ordered async emission. */
class SocketChannel {
  private inflight = 0;
  private closed = false;
  private chain: Promise<void> = Promise.resolve();
  private alive = true;
  private heartbeat: ReturnType<typeof setInterval> | undefined;
  /** Teardown hooks run exactly once when the socket dies (close or error). */
  private readonly cleanups: (() => void)[] = [];

  constructor(
    private readonly socket: WebSocket,
    private readonly onIdle: () => void
  ) {
    socket.on('pong', () => {
      this.alive = true;
    });
    socket.on('close', () => this.dispose());
    socket.on('error', () => this.dispose());
    this.heartbeat = setInterval(() => {
      if (!this.alive) {
        socket.terminate();
        return;
      }
      this.alive = false;
      socket.ping();
    }, HEARTBEAT_MS);
    this.heartbeat.unref();
  }

  get isOpen(): boolean {
    return !this.closed && this.socket.readyState === this.socket.OPEN;
  }

  /**
   * Registers teardown work bound to the real socket lifecycle (close and
   * error events) — not to the raw request, which can settle before async
   * connection setup finishes. Hooks also run before any late continuation
   * can observe them, see SubscriptionSet.
   */
  onClose(cleanup: () => void): void {
    if (this.closed) cleanup();
    else this.cleanups.push(cleanup);
  }

  /** Sends one frame; returns false when the connection is gone or stalled. */
  send(frame: string): boolean {
    if (!this.isOpen) return false;
    if (this.socket.bufferedAmount > BUFFERED_BYTES_LIMIT) {
      this.close(1013, 'backpressure');
      return false;
    }
    this.inflight++;
    if (this.inflight > OUTBOUND_LIMIT) {
      this.close(1013, 'backpressure');
      return false;
    }
    this.socket.send(frame, () => {
      this.inflight--;
    });
    return true;
  }

  /** Runs a task after everything queued before it, preserving event order. */
  serialize(task: () => Promise<void>): void {
    this.chain = this.chain.then(task).catch(() => {
      /* emit failures end this connection via send/close, never the app */
    });
  }

  close(code: number, reason: string): void {
    if (this.closed) return;
    try {
      this.socket.close(code, reason);
    } catch {
      this.socket.terminate();
    }
  }

  private dispose(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.heartbeat) clearInterval(this.heartbeat);
    for (const cleanup of this.cleanups.splice(0)) {
      try {
        cleanup();
      } catch {
        /* teardown is best-effort; the socket is dead either way */
      }
    }
    this.onIdle();
  }
}

/**
 * Connection-lifetime session watchdog (P01/P06). Owns the bounded background
 * re-check and the pre-command freshness gate for one verified connection.
 *
 * Freshness rule: a command is only admitted by a check that STARTED after
 * the command arrived — a check already in flight from an earlier background
 * tick can never satisfy it, because the underlying database read may predate
 * the revocation. Checks never overlap (single in-flight per connection); a
 * command arriving during a stale check waits for it to settle and then runs
 * its own. Every check is bounded by the timeout budget; a hung identity
 * store fails the connection closed instead of holding it open. Once the
 * owning connection dies, stop() cancels the timers, force-settles any
 * pending check to false (so a queued gate cannot be admitted by a result
 * observed after closure) and silences further reporting.
 */
class SessionWatch {
  private timer: ReturnType<typeof setInterval> | undefined;
  private checkTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlight: { ticket: number; promise: Promise<boolean> } | null = null;
  /** Force-settles the in-flight check; used by stop() to unblock gates. */
  private settlePending: (() => void) | null = null;
  private ticket = 0;
  private dead = false;

  constructor(
    private readonly token: string,
    private readonly revalidation: SessionRevalidation,
    private readonly closeSocket: (code: 1008 | 1011, reason: string) => void,
    private readonly onProblem: (name: string, message: string) => void
  ) {}

  start(): void {
    if (this.dead) return;
    const intervalMs = this.revalidation.intervalMs ?? SESSION_REVALIDATION_INTERVAL_MS;
    this.timer = setInterval(() => this.background(), intervalMs);
    this.timer.unref();
  }

  /**
   * Releases the background timer and the pending check's timeout timer, and
   * force-settles an in-flight check to false so no queued gate can be
   * admitted by (or wait forever on) a result observed after closure. The
   * watch never reports or admits anything after this.
   */
  stop(): void {
    this.dead = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    if (this.checkTimer) {
      clearTimeout(this.checkTimer);
      this.checkTimer = null;
    }
    const settle = this.settlePending;
    this.settlePending = null;
    settle?.();
  }

  /**
   * Pre-command gate. Resolves true only via a check that started at or
   * after this call AND only while the watch is still live at resolution
   * time. False always means the connection must not execute: either the
   * watch closed the socket (1008 revoked / 1011 failed) or it stopped
   * (connection gone). The caller re-checks the socket before acting too.
   */
  ensureFresh(): Promise<boolean> {
    if (this.dead) return Promise.resolve(false);
    const ticket = ++this.ticket;
    const current = this.inFlight;
    if (!current) return this.run(ticket);
    if (current.ticket >= ticket) return current.promise.then((ok) => ok && !this.dead);
    // A check that started before this command is stale by definition: wait
    // for it to settle, then reuse only a check that started in the meantime
    // (a later tick), otherwise run a dedicated one. Commands are serialized
    // per connection, so at most one demand can wait here.
    return current.promise
      .then(() => {
        if (this.dead) return false;
        const next = this.inFlight;
        return next ? next.promise : this.run(ticket);
      })
      .then((ok) => ok && !this.dead);
  }

  /** Background tick: coalesces into any in-flight check, never overlaps. */
  private background(): void {
    if (this.dead || this.inFlight) return;
    void this.run(++this.ticket);
  }

  private run(ticket: number): Promise<boolean> {
    const promise = new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean): void => {
        if (settled) return;
        settled = true;
        if (this.checkTimer) {
          clearTimeout(this.checkTimer);
          this.checkTimer = null;
        }
        if (this.settlePending === settle) this.settlePending = null;
        resolve(ok);
      };
      const settle = (): void => finish(false);
      this.settlePending = settle;
      // The budget lives here, not in a fire-and-forget wrapper, so stop()
      // can cancel it: a closed connection leaves no pending timer behind.
      const budget = this.revalidation.timeoutMs ?? SESSION_REVALIDATION_TIMEOUT_MS;
      this.checkTimer = setTimeout(() => {
        settle();
        this.fail(
          'collaboration.ws_session.check_failed',
          1011,
          'session revalidation exceeded the timeout budget'
        );
      }, budget);
      this.checkTimer.unref();
      void Promise.resolve()
        .then(() => this.revalidation.validate(this.token))
        .then(
          (valid) => {
            finish(valid);
            if (!valid)
              this.fail(
                'collaboration.ws_session.revoked',
                1008,
                'session revoked, expired or account disabled'
              );
          },
          () => {
            settle();
            // The raw identity error never reaches the monitor: database and
            // provider messages can carry connection details.
            this.fail('collaboration.ws_session.check_failed', 1011, 'session revalidation failed');
          }
        );
    });
    this.inFlight = { ticket, promise };
    void promise.then(
      () => {
        if (this.inFlight?.promise === promise) this.inFlight = null;
      },
      () => {
        if (this.inFlight?.promise === promise) this.inFlight = null;
      }
    );
    return promise;
  }

  /** Fails the connection closed exactly once; silent after stop(). */
  private fail(event: string, code: 1008 | 1011, reason: string): void {
    if (this.dead) return;
    this.stop();
    this.closeSocket(code, code === 1008 ? 'session revoked' : 'session check failed');
    try {
      this.onProblem(event, reason);
    } catch {
      // Diagnostics must never prevent revocation or escape the watchdog.
    }
  }
}

/**
 * Per-connection collaboration subscription bookkeeping with teardown. The
 * set seals once cleared: an async setup continuation that races a closed
 * socket gets `false` from add() and must unwind the subscription it just
 * created — a late add can never leave an orphaned tail behind.
 */
class SubscriptionSet {
  private readonly entries = new Map<string, () => void>();
  private sealed = false;

  constructor(private readonly limit: number) {}

  has(collaborationId: string): boolean {
    return this.entries.has(collaborationId);
  }

  add(collaborationId: string, unsubscribe: () => void): boolean {
    if (this.sealed) return false;
    if (this.entries.has(collaborationId)) return true;
    if (this.entries.size >= this.limit) return false;
    this.entries.set(collaborationId, unsubscribe);
    return true;
  }

  remove(collaborationId: string): void {
    const unsubscribe = this.entries.get(collaborationId);
    if (!unsubscribe) return;
    this.entries.delete(collaborationId);
    try {
      unsubscribe();
    } catch {
      /* tail detach is best-effort */
    }
  }

  clear(): void {
    this.sealed = true;
    for (const id of [...this.entries.keys()]) this.remove(id);
  }
}

/**
 * Tails one resolved handle's event log from `afterSequence` through the
 * compat translation — the poll-based twin of the retired store tail. The
 * cursor and the emitted `seq`s are WIRE-space (compat renumbers translated
 * session events +1 and widens a fresh 0 cursor); the cursor the client sends
 * back is already on that ruler. The
 * backlog drains first, in order; the live tail attaches at the drained
 * cursor so its own first poll can never overtake the replay. Cancellation
 * is part of the contract: `unsubscribe` may be called at any point,
 * including while a replay page is still awaited, and a cancelled tail never
 * leaves a timer behind — a closed connection cannot leak a poll.
 */
function tailEvents(
  compat: CollaborationCompat,
  resolved: LegacyCollaborationHandle,
  afterSequence: number,
  emit: (event: LegacyCollaborationEvent, replay: boolean) => void
): { unsubscribe: () => void; started: Promise<boolean> } {
  let cursor = afterSequence;
  let cancelled = false;
  let detach: (() => void) | null = null;
  const deliver = (event: LegacyCollaborationEvent, replay: boolean): void => {
    if (!cancelled && event.seq > cursor) {
      emit(event, replay);
      cursor = event.seq;
    }
  };
  const unsubscribe = (): void => {
    cancelled = true;
    const release = detach;
    detach = null;
    release?.();
  };
  const started = (async () => {
    for (;;) {
      if (cancelled) return false;
      const page = await compat.events(resolved, { after: cursor, limit: REPLAY_PAGE });
      if (cancelled) return false;
      for (const event of page.events) deliver(event, true);
      if (page.events.length < REPLAY_PAGE) break;
    }
    if (cancelled) return false;
    detach = compat.subscribe(resolved, cursor, (events) => {
      for (const event of events) deliver(event, false);
    });
    if (cancelled) {
      // Cancelled while the last replay page was in flight: release the tail
      // this call just created instead of leaking it past the dead socket.
      detach();
      detach = null;
      return false;
    }
    return true;
  })().catch(() => false);
  return { unsubscribe, started };
}

export function registerCollaborationWebSockets(
  app: FastifyInstance,
  options: CollaborationWebSocketOptions
): void {
  const { compat, monitor, kickExecution, tenantId, workspaceId = 'default' } = options;
  /**
   * Resolve a wire handle under THIS connection's tenant — the principal's
   * tenant when identity verified, the deployment tenant for the
   * trusted-local profile. Null is the honest unknown handle.
   */
  const resolveHandle = async (
    principalTenantId: string | null,
    handle: string
  ): Promise<LegacyCollaborationHandle | null> => {
    const tenant = principalTenantId ?? tenantId;
    if (!tenant) return null;
    return compat.resolve(tenant, handle);
  };
  const canRead = async (
    request: import('node:http').IncomingMessage,
    collaborationId: string,
    resolved?: LegacyCollaborationHandle
  ): Promise<boolean> => {
    const principal = request.sessionPrincipal;
    if (!principal) return options.sessionRevalidation === undefined;
    const found = resolved ?? (await resolveHandle(principal.user.tenantId, collaborationId));
    if (!found) return false;
    const workspace =
      found.disposition === 'translated' ? found.session.workspaceId : found.historical.workspaceId;
    if (workspace !== workspaceId) return false;
    const membership = await compat.membershipOf(found, 'human', principal.user.id);
    return membership?.status === 'active';
  };
  /**
   * US08 policy narrowing on top of the boolean gate: a membership that is
   * still active but CHANGED (role downgrade, policy revision bump) must
   * force the client to re-sync instead of silently keeping the old view.
   * Null = no principal (trusted local) or not a member; callers treat a
   * stamp CHANGE as "membership changed" and close, matching E02's
   * no-silent-re-scoping rule. Readonly rosters are frozen by retirement,
   * so their stamps never change.
   */
  const membershipStamp = async (
    request: import('node:http').IncomingMessage,
    collaborationId: string,
    resolved?: LegacyCollaborationHandle
  ): Promise<string | null> => {
    const principal = request.sessionPrincipal;
    if (!principal) return null;
    const found = resolved ?? (await resolveHandle(principal.user.tenantId, collaborationId));
    if (!found) return null;
    const membership = await compat.membershipOf(found, 'human', principal.user.id);
    if (!membership) return null;
    return [
      membership.status,
      membership.role,
      membership.membershipId,
      membership.policyRevision,
      membership.updatedAt
    ].join(':');
  };
  const maxConnections = options.maxConnections ?? 64;
  const live = new Set<SocketChannel>();

  const track = (socket: WebSocket): SocketChannel | null => {
    if (live.size >= maxConnections) {
      socket.close(1013, 'connection limit');
      return null;
    }
    const channel = new SocketChannel(socket, () => live.delete(channel));
    live.add(channel);
    return channel;
  };

  /**
   * Connection-lifetime session watchdog, or null for trusted-local
   * connections — the legacy profile stays ungated and carries no
   * revalidation timer at all.
   *
   * Fail closed: when the revalidation hook is wired (identity active) but a
   * connection arrives without its session token, the connection's
   * authenticity cannot be re-verified, so it is closed 1011 here and null
   * is returned — callers treat null with identity active as "rejected",
   * never as a silent downgrade to the ungated behavior.
   */
  const startSessionWatch = (
    channel: SocketChannel,
    token: string | undefined,
    contextId?: string
  ): SessionWatch | null => {
    if (!options.sessionRevalidation) return null;
    if (!token) {
      channel.close(1011, 'session token missing');
      try {
        monitor.record({
          layer: 'L5',
          level: 'warn',
          component: 'api',
          name: 'collaboration.ws_session.token_missing',
          message: 'Identity is active but the upgrade carried no session token'
        });
      } catch {
        // A diagnostic failure must not change the authentication decision.
      }
      return null;
    }
    const watch = new SessionWatch(
      token,
      {
        ...options.sessionRevalidation,
        validate: (value) => options.sessionRevalidation!.validate(value, contextId)
      },
      (code, reason) => channel.close(code, reason),
      (name, message) =>
        monitor.record({
          layer: 'L5',
          level: name === 'collaboration.ws_session.revoked' ? 'info' : 'warn',
          component: 'api',
          name,
          message
        })
    );
    // Real socket lifecycle (close/error), never the raw request: the
    // watchdog's timer must die with the connection that owns it.
    channel.onClose(() => watch.stop());
    watch.start();
    return watch;
  };
  const identityActive = options.sessionRevalidation !== undefined;

  app.addHook('preClose', async () => {
    for (const channel of live) channel.close(1001, 'server shutdown');
  });

  const parseCursor = (raw: string | undefined): number | null => {
    if (raw === undefined || raw === '') return 0;
    if (!/^\d{1,10}$/.test(raw)) return null;
    return Number(raw);
  };

  // Event cursors are WIRE-space (the frozen legacy line numbers from 1;
  // compat.events renumbers translated session events +1 onto it and widens a
  // fresh cursor of 0 to "from the beginning"), so the client's afterSequence
  // passes straight through to the translation — whichever disposition minted
  // the frames, the cursor the client sends back is on the same ruler.

  // --- Collaboration Channel: server-push-only event frames ---------------

  app.get(CHANNEL_PATH, { websocket: true }, (socket, request) => {
    const query = request.query as Record<string, string | undefined>;
    const collaborationId = text(query['collaborationId']).trim();
    const afterSequence = parseCursor(query['afterSequence']);
    const offered = offeredProtocols(request.headers['sec-websocket-protocol']);
    const channel = track(socket);
    if (!channel) return;
    if (!collaborationId || afterSequence === null || !offered.includes(CHANNEL_PROTOCOL)) {
      channel.close(1008, 'invalid collaboration channel request');
      return;
    }
    // Read-only push still stops for revoked sessions: the background watch
    // closes idle sockets within the revalidation window.
    if (
      identityActive &&
      startSessionWatch(
        channel,
        request.raw.sessionToken,
        request.raw.sessionPrincipal?.user.id
      ) === null
    )
      return;
    void (async () => {
      const resolved = await resolveHandle(
        request.raw.sessionPrincipal?.user.tenantId ?? null,
        collaborationId
      );
      if (!resolved || !(await canRead(request.raw, collaborationId, resolved))) {
        channel.close(1008, 'collaboration not found');
        return;
      }
      const subscriptions = new SubscriptionSet(1);
      // Teardown binds to the real socket (close/error). A close that lands
      // mid-setup seals the set, so the continuation below cannot leave a
      // late tail subscribed after the connection is already gone.
      channel.onClose(() => subscriptions.clear());
      // US08: the admission-time membership stamp; a later frame seeing a
      // different stamp closes with 'membership changed' so the client
      // re-syncs under the new policy instead of trusting the old view.
      const admittedStamp = await membershipStamp(request.raw, collaborationId, resolved);
      const tail = tailEvents(compat, resolved, afterSequence, (event) => {
        channel.serialize(async () => {
          if (!(await canRead(request.raw, collaborationId))) {
            channel.close(1008, 'membership revoked');
            return;
          }
          if ((await membershipStamp(request.raw, collaborationId)) !== admittedStamp) {
            channel.close(1008, 'membership changed');
            return;
          }
          // The legacy client drops any frame whose actor is absent.
          channel.send(
            JSON.stringify({
              eventId: `${event.collaborationId}:${event.seq}`,
              collaborationId: event.collaborationId,
              sequence: event.seq,
              type: event.type,
              actor: event.actor,
              payload: event.payload,
              occurredAt: event.occurredAt.toISOString()
            })
          );
        });
      });
      if (!subscriptions.add(collaborationId, tail.unsubscribe)) {
        // The socket died while the handle was resolving; unwind the tail
        // this handler created instead of leaking it.
        tail.unsubscribe();
        return;
      }
      const ok = await tail.started;
      if (!ok) channel.close(1011, 'channel failure');
    })().catch(() => channel.close(1011, 'channel failure'));
  });

  // --- Runtime Channel: full-duplex command/ack/event envelopes -----------

  app.get(RUNTIME_PATH, { websocket: true }, (socket, request) => {
    const offered = offeredProtocols(request.headers['sec-websocket-protocol']);
    const channel = track(socket);
    if (!channel) return;
    if (!offered.includes(RUNTIME_PROTOCOL)) {
      channel.close(1002, 'subprotocol not accepted');
      return;
    }
    // Verified at upgrade by the arbiter when identity is active; the trusted
    // local profile falls back to the legacy placeholder author.
    const principal = request.raw.sessionPrincipal;
    const actorId = principal?.user.id ?? 'legacy-web';
    const connectionTenantId = principal?.user.tenantId ?? null;
    // Connection-lifetime revocation: null on trusted-local connections, which
    // keep the legacy ungated semantics with no timers and no checks. With
    // identity active, null means the connection was rejected (closed 1011).
    const sessionWatch = startSessionWatch(
      channel,
      request.raw.sessionToken,
      request.raw.sessionPrincipal?.user.id
    );
    if (identityActive && sessionWatch === null) return;

    /**
     * Pre-command session gate: true only when the verdict comes from a
     * check that started after the command arrived AND the socket is still
     * open after the await. Runs only when a session is being tracked.
     */
    const gateSession = async (watch: SessionWatch): Promise<boolean> => {
      const fresh = await watch.ensureFresh();
      return fresh && channel.isOpen;
    };
    /**
     * Role gate (S2), same matrix as the compat REST routes. With a
     * verified session the command actor must be an active member whose
     * role admits the action; trusted-local connections (no identity) stay
     * ungated.
     */
    const gateAction = async (
      resolved: LegacyCollaborationHandle,
      action: LegacyCollaborationAction
    ): Promise<string | null> => {
      if (!principal) return null;
      const workspace =
        resolved.disposition === 'translated'
          ? resolved.session.workspaceId
          : resolved.historical.workspaceId;
      if (workspace !== workspaceId) return 'not a participant of this collaboration';
      const member = await compat.membershipOf(resolved, 'human', actorId);
      if (!member || member.status !== 'active') return 'not a participant of this collaboration';
      if (!legacyRoleAllowed(member.role, action))
        return `role ${member.role} may not perform ${action}`;
      return null;
    };

    const subscriptions = new SubscriptionSet(MAX_SUBSCRIPTIONS);
    const seenCommands = new Map<
      string,
      {
        signature: string;
        state: 'pending' | 'accepted' | 'rejected';
        accepted: RuntimeEnvelope | null;
      }
    >();
    const seenOrder: string[] = [];
    let lastSequence = 0;

    const sendEnvelope = (envelope: RuntimeEnvelope): boolean =>
      channel.send(JSON.stringify(envelope));

    /**
     * Acks ride the same serialization chain as replayed events so a
     * subscription ack can never overtake the backlog it acknowledges —
     * the legacy client advances its cursor per event, not per ack.
     */
    const ack = (command: RuntimeEnvelope, payload: unknown, runId?: string): void => {
      const response: RuntimeEnvelope = {
        version: 1,
        kind: 'ack',
        type: 'command.accepted',
        id: newEntityId(),
        scope: command.scope,
        ...(command.collaborationId ? { collaborationId: command.collaborationId } : {}),
        ...(runId ? { runId } : {}),
        correlationId: command.id,
        sentAt: nowIso(),
        payload
      };
      const seen = seenCommands.get(command.id);
      if (seen) {
        seen.state = 'accepted';
        if (command.type === 'run.start' || command.type === 'message.send')
          seen.accepted = response;
      }
      channel.serialize(async () => {
        sendEnvelope(response);
      });
    };

    const rejectCommand = (
      command: RuntimeEnvelope | null,
      code: string,
      message: string,
      retryable = false,
      recordOutcome = true
    ): void => {
      if (command && recordOutcome) {
        const seen = seenCommands.get(command.id);
        if (seen) seen.state = 'rejected';
      }
      channel.serialize(async () => {
        sendEnvelope({
          version: 1,
          kind: 'error',
          type: 'command.rejected',
          id: newEntityId(),
          scope: command?.scope ?? 'connection',
          ...(command?.collaborationId ? { collaborationId: command.collaborationId } : {}),
          ...(command ? { correlationId: command.id } : {}),
          sentAt: nowIso(),
          payload: { code, message, retryable }
        });
      });
    };

    /** Emits one translated event as a legacy envelope, run view embedded. */
    const forwardEvent = async (
      resolved: LegacyCollaborationHandle,
      event: LegacyCollaborationEvent,
      replayRunViews?: Map<string, Promise<Record<string, unknown> | null>>
    ): Promise<void> => {
      const payload: Record<string, unknown> = { ...event.payload };
      const runId = text(payload['runId']);
      if (runId) {
        let projected = replayRunViews?.get(runId);
        if (!projected) {
          projected = compat.runView(resolved, runId);
          replayRunViews?.set(runId, projected);
        }
        const runView = await projected;
        if (runView) payload['run'] = runView;
      }
      const sent = sendEnvelope({
        version: 1,
        kind: 'event',
        type: event.type,
        id: `${event.collaborationId}:${event.seq}`,
        scope: 'collaboration',
        collaborationId: event.collaborationId,
        ...(runId ? { runId } : {}),
        sequence: event.seq,
        occurredAt: event.occurredAt.toISOString(),
        sentAt: nowIso(),
        payload
      });
      if (sent && event.seq > lastSequence) lastSequence = event.seq;
    };

    /** replay.completed rides the chain so it lands after the events it terminates. */
    const sendReplayCompleted = (): void => {
      channel.serialize(async () => {
        sendEnvelope({
          version: 1,
          kind: 'event',
          type: 'replay.completed',
          id: newEntityId(),
          scope: 'connection',
          sentAt: nowIso(),
          payload: { lastSequence }
        });
      });
    };

    /** Subscribes (if new) and replays the backlog after `afterSequence`. */
    const replayAndTail = async (
      collaborationId: string,
      afterSequence: number
    ): Promise<'ok' | 'missing' | 'limit'> => {
      const resolved = await resolveHandle(connectionTenantId, collaborationId);
      if (!resolved || !(await canRead(request.raw, collaborationId, resolved))) return 'missing';
      // A historical replay projects the current durable run view, not an
      // event-time snapshot. Reuse that view for repeated events of one run;
      // live events bypass the cache so subsequent state transitions stay fresh.
      const replayRunViews = new Map<string, Promise<Record<string, unknown> | null>>();
      const emit = (event: LegacyCollaborationEvent, replay: boolean): void =>
        channel.serialize(async () => {
          if (!(await canRead(request.raw, collaborationId))) {
            subscriptions.remove(collaborationId);
            return;
          }
          await forwardEvent(resolved, event, replay ? replayRunViews : undefined);
        });
      if (!subscriptions.has(collaborationId)) {
        const tail = tailEvents(compat, resolved, afterSequence, emit);
        if (!subscriptions.add(collaborationId, tail.unsubscribe)) {
          tail.unsubscribe();
          return 'limit';
        }
        const started = await tail.started;
        channel.serialize(async () => replayRunViews.clear());
        return started ? 'ok' : 'missing';
      }
      // Already tailing: this requester only needs its own backlog replay;
      // the client drops rows at or below its own cursor.
      let cursor = afterSequence;
      for (;;) {
        const page = await compat.events(resolved, { after: cursor, limit: REPLAY_PAGE });
        for (const event of page.events) {
          if (event.seq > cursor) {
            emit(event, true);
            cursor = event.seq;
          }
        }
        if (page.events.length < REPLAY_PAGE) break;
      }
      channel.serialize(async () => replayRunViews.clear());
      return 'ok';
    };

    /**
     * Kicks the single-flight execution pump without holding the command ack:
     * the legacy protocol acks admission immediately and streams progress as
     * events, so a slow model must never stall this connection's pipeline
     * (commands are serialized). The pump funnels every kick through one
     * dispatch/convergence pass, so overlapping kicks never stack (R09).
     */
    const kick = (): void => kickExecution();

    /**
     * The unified admission receipt in the legacy input-receipt shape the
     * unchanged client accepts for message.send (`collaborationInputReceipt`:
     * accepted/collaborationId/inputId/messageId/requestedMode∈{steer,queue,
     * auto}/delivery∈{next_step,next_turn}/status∈{pending,applied,promoted}/
     * sourceRunId all mandatory). The retired outer-run ladder contributed
     * the source run fact; at admission time the input is its own source of
     * record (residual fidelity note).
     */
    const admissionReceipt = (
      collaborationId: string,
      inputId: string,
      created: boolean,
      requestedMode: 'queue' | 'auto',
      clientMessageId?: string
    ): Record<string, unknown> => ({
      accepted: true,
      created,
      collaborationId,
      inputId,
      messageId: inputId,
      ...(clientMessageId ? { clientMessageId } : {}),
      requestedMode,
      delivery: 'next_turn',
      status: 'applied',
      sourceRunId: inputId,
      createdAt: nowIso()
    });

    /**
     * run.start keeps the legacy run-snapshot ack where the ledger already
     * holds the run the admission input created (the pump claims it within
     * the bounded window); otherwise the caller falls back to the receipt.
     * The session's latest run is the honest candidate — the input was just
     * admitted, and runs list in created_at order.
     */
    const awaitAdmittedRun = async (
      resolved: LegacyCollaborationHandle
    ): Promise<{ id: string; view: Record<string, unknown> } | null> => {
      for (let round = 0; round < RUN_ACK_WAIT_ROUNDS; round += 1) {
        const records = await compat.runRecords(resolved);
        const latest = records.at(-1);
        if (latest) {
          const view = await compat.runView(resolved, latest.id);
          if (view) return { id: latest.id, view };
        }
        await new Promise((resolve) => setTimeout(resolve, RUN_ACK_WAIT_STEP_MS));
      }
      return null;
    };

    async function handleCommand(raw: string): Promise<void> {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return; // the legacy client never sends invalid JSON; ignore it like it does ours
      }
      const envelope = asRecord(parsed);
      const id = text(envelope['id']).trim();
      const type = text(envelope['type']).trim();
      const version = envelope['version'];
      const kind = envelope['kind'];
      if (version !== 1 || kind !== 'command' || !id || id.length > 256 || !type) {
        if (id) rejectCommand(null, 'command_invalid', 'malformed command envelope');
        return;
      }
      const scope = text(envelope['scope']) === 'collaboration' ? 'collaboration' : 'connection';
      let collaborationId = text(envelope['collaborationId']).trim();
      const command: RuntimeEnvelope = {
        version: 1,
        kind: 'command',
        type,
        id,
        scope,
        ...(collaborationId ? { collaborationId } : {}),
        sentAt: nowIso(),
        payload: envelope['payload']
      };
      // The unchanged client reuses requestKey as the transport ID when it
      // retries an uncertain admission. Replay accepted run receipts, and
      // permit an identical rejected request to be retried; never let a
      // changed payload borrow the old command ID.
      const signature = JSON.stringify([type, scope, collaborationId, envelope['payload']]);
      const seen = seenCommands.get(id);
      if (seen) {
        if ((type !== 'run.start' && type !== 'message.send') || seen.signature !== signature) {
          rejectCommand(
            command,
            'command_id_conflict',
            'command id reused within this connection',
            false,
            false
          );
          return;
        }
        if (seen.state === 'accepted' && seen.accepted) {
          const accepted = seen.accepted;
          channel?.serialize(async () => {
            sendEnvelope({ ...accepted, id: newEntityId(), sentAt: nowIso() });
          });
          return;
        }
        if (seen.state === 'pending') return;
        seen.state = 'pending';
      } else {
        seenCommands.set(id, { signature, state: 'pending', accepted: null });
        seenOrder.push(id);
        if (seenOrder.length > SEEN_COMMANDS_LIMIT) {
          const evicted = seenOrder.shift();
          if (evicted) seenCommands.delete(evicted);
        }
      }

      // Pre-command session gate (P01): a revoked, expired or disabled
      // session must not execute anything, and the verdict must come from a
      // check that started after this command arrived — a background check
      // already in flight before the command cannot vouch for it.
      if (sessionWatch && !(await gateSession(sessionWatch))) return;

      const payload = asRecord(command.payload);

      if (type === 'connection.resume') {
        const subsRaw = payload['subscriptions'];
        const subs = Array.isArray(subsRaw) ? subsRaw.map(asRecord) : [];
        if (subs.length > MAX_SUBSCRIPTIONS) {
          rejectCommand(command, 'command_invalid', 'too many subscriptions');
          return;
        }
        sendEnvelope({
          version: 1,
          kind: 'event',
          type: 'replay.started',
          id: newEntityId(),
          scope: 'connection',
          sentAt: nowIso(),
          payload: { count: subs.length }
        });
        const results: Array<{ collaborationId: string; subscribed: boolean }> = [];
        for (const sub of subs) {
          const subId = text(sub['collaborationId']).trim();
          const after = parseCursor(text(sub['afterSequence']) || undefined) ?? 0;
          const outcome = subId ? await replayAndTail(subId, after) : 'missing';
          results.push({ collaborationId: subId, subscribed: outcome === 'ok' });
        }
        sendReplayCompleted();
        ack(command, { accepted: true, results });
        return;
      }

      if (type === 'collaboration.subscribe' || type === 'collaboration.unsubscribe') {
        if (!collaborationId) {
          rejectCommand(command, 'command_invalid', 'collaboration scope required');
          return;
        }
        if (type === 'collaboration.unsubscribe') {
          subscriptions.remove(collaborationId);
          ack(command, { collaborationId, subscribed: false });
          return;
        }
        const after = parseCursor(text(payload['afterSequence']) || undefined) ?? 0;
        const outcome = await replayAndTail(collaborationId, after);
        if (outcome === 'missing') {
          rejectCommand(command, 'collaboration_not_found', 'no such collaboration');
          return;
        }
        if (outcome === 'limit') {
          rejectCommand(command, 'subscription_limit', 'too many active subscriptions');
          return;
        }
        ack(command, { collaborationId, subscribed: true });
        return;
      }

      if (type === 'run.start' || type === 'message.send') {
        const input = asRecord(payload['input']);
        const prompt = text(input['text']).trim();
        if (!prompt || Array.from(prompt).length > PROMPT_MAX_CHARS) {
          rejectCommand(
            command,
            'command_invalid',
            `input.text must be 1–${PROMPT_MAX_CHARS} characters`
          );
          return;
        }
        // Retired outer-face negotiation refuses honestly when PRESENT —
        // silently dropping a Document grant or plugin selection would ack a
        // submission that does not do what the client selected.
        if (input['grants'] !== undefined || payload['grants'] !== undefined) {
          rejectCommand(
            command,
            'office_grant_retired',
            'Document grants retired with the collaboration aggregate; the unified execution surface binds documents'
          );
          return;
        }
        if (payload['plugins'] !== undefined || payload['capabilityMode'] !== undefined) {
          rejectCommand(
            command,
            'plugin_selection_retired',
            'plugin selection retired with the collaboration aggregate; capabilities bind through the unified execution surface'
          );
          return;
        }
        if (payload['planRef'] !== undefined) {
          rejectCommand(
            command,
            'plan_surface_retired',
            'entry plans retired with the collaboration aggregate'
          );
          return;
        }
        // Agent selections and model/permission/context/runtime preferences
        // retire with the outer face: schema-accepted then dropped (the v1
        // REST face's recorded precedent — residual fidelity note).
        const requestKey = text(payload['requestKey']).trim() || id;
        if (!collaborationId) {
          // The unchanged frontend opens a new workspace with message.send;
          // run.start and message.send share the same session-bound,
          // idempotent first-turn admission. The deterministic legacy dedup
          // alias makes a retried first turn converge on ONE session.
          const identity = principal
            ? `${principal.user.tenantId}:${principal.user.id}`
            : `trusted-local:${actorId}`;
          const characters = Array.from(prompt);
          const title = characters.length > 42 ? `${characters.slice(0, 42).join('')}…` : prompt;
          const minted = await compat.mintImplicit({
            tenantId: principal?.user.tenantId ?? tenantId,
            workspaceId,
            ownerId: actorId,
            identityKey: identity,
            requestKey,
            title
          });
          collaborationId = minted.handle;
          command.collaborationId = collaborationId;
        }
        const resolved = await resolveHandle(connectionTenantId, collaborationId);
        if (!resolved) {
          rejectCommand(command, 'collaboration_not_found', 'no such collaboration');
          return;
        }
        const deniedSubmit = await gateAction(resolved, 'run.submit');
        if (deniedSubmit) {
          rejectCommand(command, 'forbidden', deniedSubmit);
          return;
        }
        // Unified admission represents the submitting user: an authenticated
        // principal (already membership-gated by gateAction above) by their
        // own id, the trusted-local placeholder by the session OWNER — the
        // S03 membership gate admits roster principals only, and 'legacy-web'
        // is never on one. Readonly handles retire inside submitRun before
        // any admission, so their actor stays the untranslated id.
        const submitted = await compat.submitRun(resolved, {
          requestKey,
          prompt,
          actorId:
            principal || resolved.disposition !== 'translated' ? actorId : resolved.session.ownerId
        });
        if (submitted.outcome === 'retired') {
          rejectCommand(
            command,
            'collaboration_retired',
            'the historical collaboration is read-only; the outer run ladder retired'
          );
          return;
        }
        if (submitted.outcome === 'refused') {
          rejectCommand(command, submitted.code, 'admission refused');
          return;
        }
        kick();
        // The legacy run.start ack primes the client's run snapshot; when the
        // ledger run is claimable within the bounded window, project it,
        // otherwise the honest admission receipt (live pages take the
        // message.send path, which accepts the receipt directly).
        if (type === 'run.start') {
          const admitted = await awaitAdmittedRun(resolved);
          if (admitted) {
            ack(command, { collaborationId, runId: admitted.id, run: admitted.view }, admitted.id);
            return;
          }
        }
        ack(
          command,
          admissionReceipt(
            collaborationId,
            submitted.inputId,
            submitted.outcome === 'submitted',
            'queue'
          )
        );
        return;
      }

      const runCommand = RUN_COMMANDS[type];
      if (runCommand) {
        const runId = text(envelope['runId']).trim();
        if (!collaborationId || !runId) {
          rejectCommand(command, 'command_invalid', 'collaboration and run scope required');
          return;
        }
        const resolved = await resolveHandle(connectionTenantId, collaborationId);
        if (!resolved) {
          rejectCommand(command, 'collaboration_not_found', 'no such collaboration');
          return;
        }
        const deniedCommand = await gateAction(resolved, 'run.command');
        if (deniedCommand) {
          rejectCommand(command, 'forbidden', deniedCommand);
          return;
        }
        const existing = await compat.runRecord(resolved, runId);
        if (!existing) {
          rejectCommand(command, 'run_not_found', 'no such run in this collaboration');
          return;
        }
        // cancel/interrupt/pause converge on the unified STOP semantics;
        // resume/continue map 1:1; retry refuses (a fresh advance is the
        // unified equivalent).
        const outcome = await compat.command(resolved, { runId, command: runCommand, actorId });
        if (outcome.outcome === 'retired') {
          rejectCommand(
            command,
            'collaboration_retired',
            'the historical collaboration is read-only; the outer run ladder retired'
          );
          return;
        }
        if (outcome.outcome !== 'accepted') {
          rejectCommand(command, outcome.code, `run command ${runCommand} rejected`);
          return;
        }
        kick();
        const [after, view] = await Promise.all([
          compat.runRecord(resolved, runId),
          compat.runView(resolved, runId)
        ]);
        ack(
          command,
          {
            collaborationId,
            runId,
            state: after?.status ?? existing.status,
            presentation: view?.['presentation'],
            run: view,
            updatedAt: after?.updatedAt.toISOString() ?? nowIso()
          },
          runId
        );
        return;
      }

      if (type === 'input.provide' || type === 'approval.decide') {
        if (!collaborationId || !text(envelope['runId']).trim()) {
          rejectCommand(command, 'command_invalid', 'collaboration and run scope required');
          return;
        }
        const resolved = await resolveHandle(connectionTenantId, collaborationId);
        if (!resolved) {
          rejectCommand(command, 'collaboration_not_found', 'no such collaboration');
          return;
        }
        const deniedInput = await gateAction(resolved, 'run.input');
        if (deniedInput) {
          rejectCommand(command, 'forbidden', deniedInput);
          return;
        }
        // Retired: waiting-input/approval negotiation lived on the outer run
        // ladder. Translated handles surface waits through the unified
        // session interaction surface (their run views never project
        // waiting); readonly rows are frozen — there is no run this command
        // could answer.
        rejectCommand(
          command,
          'interaction_surface_retired',
          'waiting-input answers live on the unified session surface; the outer interaction ladder retired'
        );
        return;
      }

      if (type === 'input.append') {
        if (!collaborationId) {
          rejectCommand(command, 'command_invalid', 'collaboration scope required');
          return;
        }
        const resolved = await resolveHandle(connectionTenantId, collaborationId);
        if (!resolved) {
          rejectCommand(command, 'collaboration_not_found', 'no such collaboration');
          return;
        }
        const deniedAppend = await gateAction(resolved, 'run.input');
        if (deniedAppend) {
          rejectCommand(command, 'forbidden', deniedAppend);
          return;
        }
        const mode = text(payload['mode']);
        const source = text(payload['source']) || 'composer';
        const clientMessageId = text(payload['clientMessageId']);
        const appendInput = asRecord(payload['input']);
        const appendText = text(appendInput['text']).trim();
        if (
          !['steer', 'queue', 'auto'].includes(mode) ||
          !['composer', 'form', 'meeting_transcript', 'meeting_end'].includes(source) ||
          !appendText ||
          Array.from(appendText).length > PROMPT_MAX_CHARS ||
          clientMessageId.length > 256
        ) {
          rejectCommand(command, 'collaboration_input_invalid', 'invalid input.append payload');
          return;
        }
        if (appendInput['grants'] !== undefined || payload['grants'] !== undefined) {
          rejectCommand(
            command,
            'office_grant_retired',
            'Document grants retired with the collaboration aggregate; the unified execution surface binds documents'
          );
          return;
        }
        if (payload['plugins'] !== undefined || payload['capabilityMode'] !== undefined) {
          rejectCommand(
            command,
            'plugin_selection_retired',
            'plugin selection retired with the collaboration aggregate; capabilities bind through the unified execution surface'
          );
          return;
        }
        if (mode === 'steer') {
          // Steering is defined exactly for a durably waiting outer run; the
          // waiting ladder retired and the unified admission surface owns
          // steering decisions now.
          rejectCommand(
            command,
            'steer_retired',
            'mid-flight steering is owned by the unified admission surface; the outer waiting ladder retired'
          );
          return;
        }
        // queue/auto with the waiting ladder retired promotes the input
        // through admission — the same honest path as message.send.
        const deniedSubmit = await gateAction(resolved, 'run.submit');
        if (deniedSubmit) {
          rejectCommand(command, 'forbidden', deniedSubmit);
          return;
        }
        const requestKey = clientMessageId || id;
        const submitted = await compat.submitRun(resolved, {
          requestKey,
          prompt: appendText,
          // Same representation rule as run.start: authenticated principals by
          // id, trusted-local by the session owner (S03 roster gate); readonly
          // handles retire inside submitRun before any admission.
          actorId:
            principal || resolved.disposition !== 'translated' ? actorId : resolved.session.ownerId,
          // Mode-faithful semantics: auto keeps the mainline-advance meaning
          // (idle → scheduled, busy → queued); an explicit queue append stays
          // queued for the scheduler, never an eager run intent.
          kind: mode === 'auto' ? 'advance' : 'queue'
        });
        if (submitted.outcome === 'retired') {
          rejectCommand(
            command,
            'collaboration_retired',
            'the historical collaboration is read-only; the outer run ladder retired'
          );
          return;
        }
        if (submitted.outcome === 'refused') {
          rejectCommand(command, submitted.code, 'admission refused');
          return;
        }
        kick();
        ack(
          command,
          admissionReceipt(
            collaborationId,
            submitted.inputId,
            submitted.outcome === 'submitted',
            mode === 'auto' ? 'auto' : 'queue',
            clientMessageId || undefined
          )
        );
        return;
      }

      if (type === 'plan.draft' || type === 'plan.get' || type === 'plan.confirm') {
        if (!collaborationId) {
          rejectCommand(command, 'command_invalid', 'collaboration scope required');
          return;
        }
        // Entry plans retired with the outer aggregate: capability binding is
        // sealed by the unified execution surface, not negotiated per run.
        rejectCommand(
          command,
          'plan_surface_retired',
          'entry plans retired with the collaboration aggregate; capabilities bind through the unified execution surface'
        );
        return;
      }

      if (type === 'context.compact') {
        if (!collaborationId) {
          rejectCommand(command, 'command_invalid', 'collaboration scope required');
          return;
        }
        const resolved = await resolveHandle(connectionTenantId, collaborationId);
        if (!resolved) {
          rejectCommand(command, 'collaboration_not_found', 'no such collaboration');
          return;
        }
        const deniedCompact = await gateAction(resolved, 'run.command');
        if (deniedCompact) {
          rejectCommand(command, 'forbidden', deniedCompact);
          return;
        }
        // Context compaction is owned by the unified session memory surface.
        rejectCommand(
          command,
          'context_compact_retired',
          'context compaction is owned by the unified session memory surface'
        );
        return;
      }

      rejectCommand(command, 'command_unknown', `unknown command type ${type}`);
    }

    // The serialized command queue is bounded (MAX_PENDING_COMMANDS): each
    // queued command now waits on a database-backed session check, so an
    // unbounded chain would let one socket stall the pipeline indefinitely.
    // Overflow closes 1013; entries already queued when the connection dies
    // are dropped instead of executed.
    let pendingCommands = 0;
    socket.on('message', (raw: unknown) => {
      if (!channel.isOpen) return;
      const frame = typeof raw === 'string' ? raw : String(raw);
      if (pendingCommands >= MAX_PENDING_COMMANDS) {
        channel.close(1013, 'command backlog');
        return;
      }
      pendingCommands++;
      channel.serialize(async () => {
        pendingCommands--;
        if (!channel.isOpen) return;
        try {
          await handleCommand(frame);
        } catch {
          // Unexpected internal failure: fail the connection honestly so the
          // client resends its pending commands instead of timing them out.
          channel.close(1011, 'command failure');
        }
      });
    });
    // Real socket lifecycle (close/error), so a connection that dies mid-
    // replay still unsubscribes every tail it owns.
    channel.onClose(() => subscriptions.clear());

    // Legacy handshake frame; the old frontend ignores it (connection scope),
    // other legacy consumers key their heartbeat off it.
    sendEnvelope({
      version: 1,
      kind: 'event',
      type: 'connection.ready',
      id: newEntityId(),
      scope: 'connection',
      sentAt: nowIso(),
      payload: {
        connectionId: newEntityId(),
        protocol: RUNTIME_PROTOCOL,
        heartbeatSeconds: 20
      }
    });
    monitor.record({
      layer: 'L5',
      level: 'info',
      component: 'api',
      name: 'collaboration.runtime.connected',
      message: 'Legacy runtime channel opened'
    });
    socket.on('close', () => {
      monitor.record({
        layer: 'L5',
        level: 'info',
        component: 'api',
        name: 'collaboration.runtime.closed',
        message: 'Legacy runtime channel closed'
      });
    });
  });
}

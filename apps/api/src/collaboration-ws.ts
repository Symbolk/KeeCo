import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import { OFFICE_PLUGIN_KEY } from '@keeco/execution-plane';
import { parseSkillUpgradeDecision } from '@keeco/skills';
import { grantFromWire, validGrant, type DocumentStore } from '@keeco/document';
import { reviewScopeValid } from '@keeco/office';
import { runSubmitSchema } from '@keeco/contracts';
const modelParameterRequestSchema = runSubmitSchema.pick({
  thinkingEffort: true,
  speedPreference: true,
  modelParameters: true,
  modelParameterProfileRevision: true
});
import type { FastifyInstance } from 'fastify';
import '@fastify/websocket';
import type { WebSocket } from 'ws';
import type { MonitorService } from '@keeco/monitor';
import type {
  CollaborationEventRow,
  CollaborationRunObservation,
  CollaborationService,
  EntryPlanRef,
  OuterRunRecord,
  OuterRuntimeModeBinding,
  OfficeRunReview,
  OuterStatus
} from '@keeco/collaboration';
import {
  approvalDecisionDigest,
  roleAllowed,
  type CollaborationAction
} from '@keeco/collaboration';

/**
 * Compatibility layer for the legacy frontend's two collaboration WebSockets.
 * Protocol inventory: docs/migration/collaboration-ws-protocol.md; the frame
 * validation rules implemented here were read out of the legacy client
 * transports (src/client/shared/api/collaborationChannel.ts and
 * collaborationRuntime.ts), which silently drop anything malformed — so every
 * frame we emit must satisfy them exactly.
 *
 * Authentication (S2): when identity is active, the app's upgrade arbiter
 * requires a valid session cookie and a same-origin Origin header before any
 * frame reaches this router, and hands the verified principal plus the raw
 * session token down on the raw request — runtime commands then act as the
 * session user (message.send answers carry its user id as author). Without a
 * database the endpoints share the foundation's trusted-local scope and use
 * the legacy placeholder author. Tenant binding is by construction — the
 * single-tenant profile resolves every session to the configured tenant.
 *
 * Connection-lifetime revocation (P01/P06): a session that was valid at
 * upgrade can be revoked at any moment (logout, password change, TTL expiry,
 * account suspension). When `sessionRevalidation` is wired, every verified
 * connection runs a bounded background re-check (5s interval, 5s per-check
 * budget, worst case 10s to close an idle revoked socket) and every runtime
 * command is gated by a check that started after the command arrived; a
 * revoked session is closed 1008 and an unhealthy or hung check closes 1011
 * (fail closed). Without the hook — the trusted-local profile — connections
 * keep the legacy ungated semantics and no timers exist.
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
  service: CollaborationService;
  monitor: MonitorService;
  /** Owner-scoped revision authority for browser-selected Office grants. */
  documentStore?: DocumentStore | null;
  /**
   * Non-blocking execution kick (R09): run submissions and commands kick the
   * app's single-flight pump instead of dispatching inline, so a slow model
   * never stalls this connection's serialized command pipeline.
   */
  kickExecution: () => void;
  /** An exact human reply is checked by the Skills domain; models cannot decide it. */
  decideSkillUpgrade?: (input: {
    tenantId: string;
    userId: string;
    collaborationId: string;
    content: string;
  }) => Promise<void>;
  /** Resolve a user-scoped wire selection to an executable semantic binding. */
  resolveRuntimeMode?: (input: {
    tenantId: string | null;
    userId: string | null;
    selection: { id: string; revision?: string };
  }) => Promise<OuterRuntimeModeBinding | null> | OuterRuntimeModeBinding | null;
  /** Installed, executable Agent names visible to this authenticated user. */
  resolveComposerAgents?: (input: {
    tenantId: string;
    userId: string;
  }) => Promise<readonly { id: string; name: string }[]>;
  /** Deployment workspace fact paired with the authenticated tenant. */
  workspaceId?: string;
  /** Concurrent websocket connections across both endpoints; excess closed. */
  maxConnections?: number;
  /**
   * Present only when identity is active (wired by app.ts). Absent — the
   * trusted-local profile — means no session watches, no pre-command checks,
   * exactly the legacy ungated behavior.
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

const LEGACY_OFFICE_PLUGIN_KEY = 'keeco.office.office';

function normalizeLegacyPluginKey(id: string): string {
  return id === LEGACY_OFFICE_PLUGIN_KEY ? OFFICE_PLUGIN_KEY : id;
}

export function entryPlanPlugins(
  value: unknown
): Parameters<CollaborationService['draftPlan']>[0]['plugins'] | null {
  const strings = (items: unknown): items is string[] =>
    Array.isArray(items) &&
    items.every((item) => typeof item === 'string' && item.trim().length > 0);
  const input = asRecord(value);
  if (!strings(input['collaborationPluginIds']) || !Array.isArray(input['agentOverrides']))
    return null;
  const agentOverrides: { agentId: string; addPluginIds: string[]; excludePluginIds: string[] }[] =
    [];
  for (const value of input['agentOverrides']) {
    const entry = asRecord(value);
    if (
      typeof entry['agentId'] !== 'string' ||
      !entry['agentId'].trim() ||
      !strings(entry['addPluginIds']) ||
      !strings(entry['excludePluginIds'])
    )
      return null;
    agentOverrides.push({
      agentId: entry['agentId'],
      addPluginIds: entry['addPluginIds'].map(normalizeLegacyPluginKey),
      excludePluginIds: entry['excludePluginIds'].map(normalizeLegacyPluginKey)
    });
  }
  return {
    collaborationPluginIds: input['collaborationPluginIds'].map(normalizeLegacyPluginKey),
    agentOverrides
  };
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Exact prefix emitted by the unchanged client's buildAgentMessageInput. */
function composerReferencePrefix(modelPrompt: string, untaggedPrompt: string): string | null {
  if (modelPrompt === untaggedPrompt) return '';
  const header = '引用消息（仅作为独立上下文，不视为当前指令）：\n';
  const separator = '\n\n当前请求：\n';
  if (!modelPrompt.startsWith(header)) return null;
  const boundary = modelPrompt.lastIndexOf(separator);
  if (boundary < header.length || modelPrompt.slice(boundary + separator.length) !== untaggedPrompt)
    return null;
  let references: unknown;
  try {
    references = JSON.parse(modelPrompt.slice(header.length, boundary));
  } catch {
    return null;
  }
  if (
    !Array.isArray(references) ||
    !references.length ||
    references.some((entry) => {
      const reference = asRecord(entry);
      return (
        typeof reference['id'] !== 'string' ||
        (reference['role'] !== 'user' && reference['role'] !== 'assistant') ||
        typeof reference['author'] !== 'string' ||
        typeof reference['content'] !== 'string'
      );
    })
  )
    return null;
  return modelPrompt.slice(0, boundary + separator.length);
}

/** The subprotocol list a client offered, as offered on the wire. */
function offeredProtocols(header: unknown): string {
  if (Array.isArray(header)) return header.join(',');
  return text(header);
}

const nowIso = () => new Date().toISOString();

// ---------------------------------------------------------------------------
// Legacy CollaborationRunView projection
// ---------------------------------------------------------------------------

const PRESENTATION_BY_STATUS: Record<
  OuterStatus,
  { lifecycle: 'active' | 'waiting' | 'terminal'; stage: number; label: string; activity: string }
> = {
  received: { lifecycle: 'active', stage: 0, label: '已接收', activity: 'admitting' },
  planning: { lifecycle: 'active', stage: 0, label: '正在规划', activity: 'planning' },
  queued: { lifecycle: 'active', stage: 1, label: '已排队', activity: 'scheduling' },
  running: { lifecycle: 'active', stage: 1, label: '正在执行', activity: 'executing' },
  waiting_input: { lifecycle: 'waiting', stage: 2, label: '等待输入', activity: 'waiting' },
  paused: { lifecycle: 'waiting', stage: 2, label: '已暂停', activity: 'paused' },
  interrupted: { lifecycle: 'waiting', stage: 2, label: '已中断', activity: 'interrupted' },
  cancelling: { lifecycle: 'waiting', stage: 2, label: '正在取消', activity: 'cancelling' },
  succeeded: { lifecycle: 'terminal', stage: 3, label: '已完成', activity: 'settled' },
  partial: { lifecycle: 'terminal', stage: 3, label: '部分完成', activity: 'settled' },
  failed: { lifecycle: 'terminal', stage: 3, label: '失败', activity: 'settled' },
  cancelled: { lifecycle: 'terminal', stage: 3, label: '已取消', activity: 'settled' }
};

/** Which legacy presentation actions each status admits. */
function allowedActions(status: OuterStatus): string[] {
  switch (status) {
    case 'received':
    case 'planning':
    case 'queued':
    case 'running':
      return ['pause', 'cancel'];
    case 'waiting_input':
    case 'cancelling':
      return ['cancel'];
    case 'paused':
      return ['continue', 'cancel'];
    case 'interrupted':
      return ['resume', 'cancel'];
    case 'failed':
      return ['retry'];
    default:
      return [];
  }
}

/**
 * Projects an outer run into the run-view shape the legacy client's
 * runFromValue() accepts: status, presentation, goal, steps, usage and
 * timestamps are all mandatory there, anything else passes through. Shared by
 * the WS envelopes and the /api/self/v1 REST read models.
 *
 * P06: a pending wait is also projected as the legacy interaction views —
 * approvalRequest for approval waits, inputRequests for input waits — carrying
 * the durable interactionId, the run version as expectedVersion and the
 * server-issued decision digests the client echoes on approval.decide.
 */
interface LegacyOutputDelta {
  sequence: number;
  kind: 'answer' | 'reasoning' | 'message';
  turn: number;
  text: string;
  createdAt: string;
}

/** Rebuild the message-surface stream from durable events after a page reload. */
export async function projectedLegacyRunOutputDeltas(
  service: CollaborationService,
  collaborationId: string,
  runIds: readonly string[]
): Promise<Map<string, Map<string, LegacyOutputDelta[]>>> {
  const requested = new Set(runIds);
  const byRun = new Map<string, Map<string, LegacyOutputDelta[]>>();
  if (!requested.size) return byRun;
  let cursor = 0;
  let head: number | undefined;
  for (;;) {
    const page = await service.listEvents(collaborationId, cursor, 500);
    head ??= page.head;
    for (const event of page.events) {
      if (event.type !== 'output.delta') continue;
      const payload = event.payload;
      const runId = payload['runId'];
      const stepId = payload['stepId'];
      const kind = payload['channel'];
      const turn = payload['turn'];
      const text = payload['delta'];
      if (
        typeof runId !== 'string' ||
        !requested.has(runId) ||
        typeof stepId !== 'string' ||
        !stepId ||
        !['answer', 'reasoning', 'message'].includes(String(kind)) ||
        typeof turn !== 'number' ||
        !Number.isSafeInteger(turn) ||
        turn < 1 ||
        typeof text !== 'string' ||
        !text
      )
        continue;
      const steps = byRun.get(runId) ?? new Map<string, LegacyOutputDelta[]>();
      const deltas = steps.get(stepId) ?? [];
      deltas.push({
        sequence: event.seq,
        kind: kind as LegacyOutputDelta['kind'],
        turn,
        text,
        createdAt: event.occurredAt.toISOString()
      });
      steps.set(stepId, deltas);
      byRun.set(runId, steps);
    }
    if (!page.events.length || page.cursor >= head) return byRun;
    cursor = page.cursor;
  }
}

export function toLegacyRunView(
  run: OuterRunRecord,
  observation?: CollaborationRunObservation | null,
  answer?: string,
  outputDeltas?: Map<string, LegacyOutputDelta[]>
): Record<string, unknown> {
  const presentation = PRESENTATION_BY_STATUS[run.status];
  const waiting = run.waiting;
  const approval =
    run.status === 'waiting_input' && waiting?.kind === 'approval' && waiting.interactionId
      ? {
          type: 'approval_request',
          status: 'pending',
          interactionId: waiting.interactionId,
          title: waiting.question,
          description: waiting.question,
          details: waiting.nativeCall
            ? [
                { label: '工具', value: waiting.nativeCall.capabilityId },
                { label: '调用', value: waiting.nativeCall.callId }
              ]
            : [],
          ...(waiting.nativeCall
            ? {
                scope: 'operation',
                stepId: waiting.nativeCall.callId,
                review: {
                  operation: waiting.nativeCall.capabilityId,
                  preview: waiting.nativeCall.preview,
                  previewTruncated: waiting.nativeCall.previewTruncated
                }
              }
            : {}),
          expectedVersion: run.version,
          approve: {
            label: '批准',
            decisionKey: 'approve',
            decisionDigest: approvalDecisionDigest({
              runId: run.id,
              interactionId: waiting.interactionId,
              expectedVersion: run.version,
              decisionKey: 'approve'
            })
          },
          reject: {
            label: '拒绝',
            decisionKey: 'reject',
            decisionDigest: approvalDecisionDigest({
              runId: run.id,
              interactionId: waiting.interactionId,
              expectedVersion: run.version,
              decisionKey: 'reject'
            })
          }
        }
      : null;
  const inputRequests =
    waiting && waiting.kind !== 'approval' && waiting.interactionId
      ? [
          {
            type: 'input_request',
            status: 'pending',
            interactionId: waiting.interactionId,
            stepId: '',
            agentName: '',
            prompt: waiting.question,
            options: [],
            expectedVersion: run.version,
            requestedAt: waiting.askedAt,
            deadline: ''
          }
        ]
      : null;
  return {
    collaborationId: run.collaborationId,
    runId: run.id,
    message: run.prompt,
    status: approval ? 'waiting_approval' : run.status,
    collaborationMode: 'adaptive',
    presentation: {
      lifecycle: presentation.lifecycle,
      stage: presentation.stage,
      label: approval ? '等待审批' : presentation.label,
      detail: run.failure ? run.failure.message : '',
      activity: presentation.activity,
      tone: 'neutral',
      allowedActions: allowedActions(run.status)
    },
    ...(run.model ? { modelPreference: run.model.identifier } : {}),
    ...(run.model?.thinkingEffort ? { thinkingEffort: run.model.thinkingEffort } : {}),
    ...(run.model?.speedPreference ? { speedPreference: run.model.speedPreference } : {}),
    ...(run.model?.parameters ? { modelParameters: run.model.parameters } : {}),
    ...(run.model?.parameterProfileRevision
      ? { modelParameterProfileRevision: run.model.parameterProfileRevision }
      : {}),
    goal: { id: run.id, title: run.prompt, outcome: '', successCriteria: [] },
    steps: [],
    usage: { modelCalls: 0, toolCalls: 0, attempts: run.attemptCount },
    ...(observation ?? {}),
    ...(outputDeltas
      ? {
          steps: (observation?.steps ?? []).map((step) => ({
            ...step,
            ...(outputDeltas.get(step.id)?.length
              ? { outputDeltas: outputDeltas.get(step.id) }
              : {})
          })),
          ...(outputDeltas.get('planning')?.length
            ? { planningOutputDeltas: outputDeltas.get('planning') }
            : {})
        }
      : {}),
    ...(run.branches ? { agents: run.branches.map((branch) => branch.agentId) } : {}),
    ...(run.failure ? { failure: run.failure } : {}),
    ...(answer ? { result: { answer } } : {}),
    ...(waiting ? { waitingInput: waiting } : {}),
    ...(approval ? { approvalRequest: approval } : {}),
    ...(inputRequests ? { inputRequests } : {}),
    createdAt: run.createdAt.toISOString(),
    updatedAt: run.updatedAt.toISOString()
  };
}

/** Read the durable inner-run answer for both live and history projections. */
export async function projectedLegacyRunView(
  service: CollaborationService,
  run: OuterRunRecord,
  outputDeltas?: Map<string, LegacyOutputDelta[]>
): Promise<Record<string, unknown>> {
  const [observation, outcome, pluginAdmission] = await Promise.all([
    service.runObservations(run.id),
    run.status === 'succeeded' || run.status === 'partial'
      ? service.projectChannelOutcome(run.id)
      : Promise.resolve(null),
    service.confirmedPluginAdmission(run)
  ]);
  return {
    ...toLegacyRunView(run, observation, outcome?.answer, outputDeltas),
    ...(pluginAdmission
      ? {
          plugins: pluginAdmission.selection,
          requestedPlugins: pluginAdmission.selection,
          capabilityMode: pluginAdmission.capabilityMode
        }
      : {})
  };
}

// ---------------------------------------------------------------------------
// Connection plumbing shared by both endpoints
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
      /* store unsubscribe is best-effort */
    }
  }

  clear(): void {
    this.sealed = true;
    for (const id of [...this.entries.keys()]) this.remove(id);
  }
}

/**
 * Tails one collaboration's event log from `afterSequence`.
 *
 * Order of operations mirrors the SSE endpoint: subscribe at the current head
 * (so the PostgreSQL poller never re-delivers the backlog), replay rows after
 * the requester's cursor, buffer live rows that land mid-replay and flush them
 * (deduplicated by seq) once the replay drains. Without this the PG store's
 * first poll would resend the entire log on top of the replay.
 *
 * Cancellation is part of the contract: `unsubscribe` may be called at any
 * point, including while the head query or a replay page is still awaited.
 * A cancelled tail never attaches a subscription that outlives the call —
 * a cancellation that lands before `subscribeEvents` skips attaching, and
 * one that lands during the await releases the just-attached subscription
 * immediately — so a closed connection can never leak a store-level tail.
 */
function tailEvents(
  service: CollaborationService,
  collaborationId: string,
  afterSequence: number,
  emit: (row: CollaborationEventRow, replay: boolean) => void
): { unsubscribe: () => void; started: Promise<boolean> } {
  let cursor = afterSequence;
  let live = false;
  let cancelled = false;
  let detach: (() => void) | null = null;
  const buffered: CollaborationEventRow[] = [];
  const deliver = (event: CollaborationEventRow, replay: boolean): void => {
    if (!cancelled && event.seq > cursor) {
      emit(event, replay);
      cursor = event.seq;
    }
  };
  const unsubscribe = (): void => {
    cancelled = true;
    const release = detach;
    detach = null;
    buffered.length = 0;
    release?.();
  };
  const started = (async () => {
    const head = (await service.listEvents(collaborationId, 0, 1)).head;
    if (cancelled) return false;
    detach = service.subscribeEvents(collaborationId, head, (events) => {
      if (cancelled) return;
      if (!live) buffered.push(...events);
      else for (const event of events) deliver(event, false);
    });
    if (cancelled) {
      // Cancelled while the head query was in flight: release the tail this
      // call just created instead of leaking it past the dead connection.
      detach();
      detach = null;
      return false;
    }
    for (;;) {
      if (cancelled) return false;
      const page = await service.listEvents(collaborationId, cursor, REPLAY_PAGE);
      if (cancelled) return false;
      for (const event of page.events) deliver(event, true);
      if (page.events.length < REPLAY_PAGE) break;
    }
    if (cancelled) return false;
    buffered.sort((a, b) => a.seq - b.seq);
    for (const event of buffered) deliver(event, false);
    buffered.length = 0;
    live = true;
    return true;
  })().catch(() => false);
  return { unsubscribe, started };
}

export function registerCollaborationWebSockets(
  app: FastifyInstance,
  options: CollaborationWebSocketOptions
): void {
  const {
    service,
    monitor,
    documentStore,
    kickExecution,
    resolveRuntimeMode,
    resolveComposerAgents,
    sessionRevalidation,
    workspaceId = 'default'
  } = options;
  const sealOfficeReviews = async (
    raw: unknown,
    actor: { tenantId: string; userId: string } | null
  ): Promise<OfficeRunReview[] | null> => {
    if (raw === undefined) return [];
    if (!Array.isArray(raw) || raw.length > 17) return null;
    const reviews: OfficeRunReview[] = [];
    const seen = new Set<string>();
    for (const item of raw) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
      const entry = item as Record<string, unknown>;
      if (entry['contract'] === 'harness.knowledge.v1') continue;
      const grant = grantFromWire(item);
      if (!grant || !validGrant(grant) || !reviewScopeValid(grant)) return null;
      const identity = JSON.stringify(grant);
      if (seen.has(identity)) return null;
      seen.add(identity);
      reviews.push(grant);
    }
    if (reviews.length > 16 || (reviews.length > 0 && (!actor || !documentStore))) return null;
    for (const review of reviews) {
      try {
        const current = await documentStore!.readDocument(actor!, review.documentId, 0);
        if (
          current.version !== review.version ||
          current.digest !== review.digest ||
          current.format !== review.format
        )
          return null;
      } catch {
        return null;
      }
    }
    return reviews;
  };
  const canRead = async (
    request: import('node:http').IncomingMessage,
    collaborationId: string
  ): Promise<boolean> => {
    const principal = request.sessionPrincipal;
    if (!principal) return sessionRevalidation === undefined;
    const [record, membership] = await Promise.all([
      service.getCollaboration(collaborationId),
      service.membership(collaborationId, 'human', principal.user.id)
    ]);
    return (
      record?.tenantId === principal.user.tenantId &&
      record.workspaceId === workspaceId &&
      membership?.status === 'active'
    );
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
    if (!sessionRevalidation) return null;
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
        ...sessionRevalidation,
        validate: (value) => sessionRevalidation.validate(value, contextId)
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
  const identityActive = sessionRevalidation !== undefined;

  app.addHook('preClose', async () => {
    for (const channel of live) channel.close(1001, 'server shutdown');
  });

  const parseCursor = (raw: string | undefined): number | null => {
    if (raw === undefined || raw === '') return 0;
    if (!/^\d{1,10}$/.test(raw)) return null;
    return Number(raw);
  };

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
      const record = await service.getCollaboration(collaborationId);
      if (!record || !(await canRead(request.raw, collaborationId))) {
        channel.close(1008, 'collaboration not found');
        return;
      }
      const subscriptions = new SubscriptionSet(1);
      // Teardown binds to the real socket (close/error). A close that lands
      // mid-setup seals the set, so the continuation below cannot leave a
      // late tail subscribed after the connection is already gone.
      channel.onClose(() => subscriptions.clear());
      const tail = tailEvents(service, collaborationId, afterSequence, (event) => {
        channel.serialize(async () => {
          if (!(await canRead(request.raw, collaborationId))) {
            channel.close(1008, 'membership revoked');
            return;
          }
          // The legacy client drops any frame whose actor is absent.
          channel.send(
            JSON.stringify({
              eventId: `${event.collaborationId}:${event.seq}`,
              collaborationId: event.collaborationId,
              sequence: event.seq,
              type: event.type,
              actor: { type: 'service', id: 'keeco' },
              payload: event.payload,
              occurredAt: event.occurredAt.toISOString()
            })
          );
        });
      });
      if (!subscriptions.add(collaborationId, tail.unsubscribe)) {
        // The socket died while getCollaboration was in flight; unwind the
        // tail this handler created instead of leaking it.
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
    // local profile (no database) falls back to the legacy placeholder author.
    const principal = request.raw.sessionPrincipal;
    const actorId = principal?.user.id ?? 'legacy-web';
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
     * Role gate (S2), same matrix as the REST collaboration routes. With a
     * verified session the command actor must be a member whose role admits
     * the action; trusted-local connections (no identity) stay ungated.
     */
    const gateAction = async (
      collaborationId: string,
      action: CollaborationAction
    ): Promise<string | null> => {
      if (!principal) return null;
      const member = await service.membership(collaborationId, 'human', actorId);
      if (!member || !(await canRead(request.raw, collaborationId)))
        return 'not a participant of this collaboration';
      if (!roleAllowed(member.role, action)) return `role ${member.role} may not perform ${action}`;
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

    /** Emits one durable event as a legacy envelope, run view embedded. */
    const forwardEvent = async (
      event: CollaborationEventRow,
      replayRunViews?: Map<string, Promise<Record<string, unknown> | null>>
    ): Promise<void> => {
      const payload: Record<string, unknown> = { ...event.payload };
      const runId = text(payload['runId']);
      if (runId) {
        let projected = replayRunViews?.get(runId);
        if (!projected) {
          projected = (async () => {
            const run = await service.getOuterRun(runId);
            return run && run.collaborationId === event.collaborationId
              ? projectedLegacyRunView(service, run)
              : null;
          })();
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
      const record = await service.getCollaboration(collaborationId);
      if (!record || !(await canRead(request.raw, collaborationId))) return 'missing';
      // A historical replay projects the current durable run view, not an
      // event-time snapshot. Reuse that view for repeated events of one run;
      // live events bypass the cache so subsequent state transitions stay fresh.
      const replayRunViews = new Map<string, Promise<Record<string, unknown> | null>>();
      const emit = (row: CollaborationEventRow, replay: boolean): void =>
        channel.serialize(async () => {
          if (!(await canRead(request.raw, collaborationId))) {
            subscriptions.remove(collaborationId);
            return;
          }
          await forwardEvent(row, replay ? replayRunViews : undefined);
        });
      if (!subscriptions.has(collaborationId)) {
        const tail = tailEvents(service, collaborationId, afterSequence, emit);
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
        const page = await service.listEvents(collaborationId, cursor, REPLAY_PAGE);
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
      let runtimeMode: OuterRuntimeModeBinding | undefined;
      if (
        ['run.start', 'message.send', 'input.append', 'plan.draft'].includes(type) &&
        payload['runtimeMode'] !== undefined &&
        payload['runtimeMode'] !== null
      ) {
        const selected = asRecord(payload['runtimeMode']);
        const selectedId = selected['id'];
        const selectedRevision = selected['revision'];
        if (
          typeof selectedId !== 'string' ||
          selectedId.trim() === '' ||
          (selectedRevision !== undefined &&
            (typeof selectedRevision !== 'string' || selectedRevision.trim() === ''))
        ) {
          rejectCommand(command, 'command_invalid', 'runtimeMode selection is invalid');
          return;
        }
        runtimeMode =
          resolveRuntimeMode === undefined
            ? undefined
            : ((await resolveRuntimeMode({
                tenantId: principal?.user.tenantId ?? null,
                userId: principal?.user.id ?? null,
                selection: {
                  id: selectedId.trim(),
                  ...(typeof selectedRevision === 'string'
                    ? { revision: selectedRevision.trim() }
                    : {})
                }
              })) ?? undefined);
        if (runtimeMode === undefined) {
          rejectCommand(
            command,
            'runtime_mode_unavailable',
            'The selected runtime mode has no composed executor'
          );
          return;
        }
      }
      if (
        ['run.start', 'message.send', 'input.append'].includes(type) &&
        payload['planRef'] !== undefined
      ) {
        rejectCommand(
          command,
          'command_invalid',
          'planRef requires plan.confirm; it cannot authorize a direct run'
        );
        return;
      }
      let selectedAgents: string[] | undefined;
      if (['run.start', 'message.send', 'input.append'].includes(type)) {
        const single = payload['agentId'];
        const many = payload['agentIds'];
        if (
          (single !== undefined && (typeof single !== 'string' || !single.trim())) ||
          (many !== undefined &&
            (!Array.isArray(many) ||
              many.some((value) => typeof value !== 'string' || !value.trim())))
        ) {
          rejectCommand(command, 'command_invalid', 'invalid Agent selection');
          return;
        }
        const listed = Array.isArray(many) ? many.map((value: string) => value.trim()) : [];
        // The original contract unions the direct Agent with explicit selections.
        if (typeof single === 'string') listed.push(single.trim());
        if (listed.length) selectedAgents = [...new Set(listed)];
      }
      const requestedContextPolicy = payload['contextPolicy'];
      if (
        ['run.start', 'message.send', 'input.append', 'plan.draft'].includes(type) &&
        requestedContextPolicy !== undefined &&
        requestedContextPolicy !== 'smart' &&
        requestedContextPolicy !== 'isolated' &&
        requestedContextPolicy !== 'explicit'
      ) {
        rejectCommand(command, 'command_invalid', 'contextPolicy is invalid');
        return;
      }
      const contextPolicy =
        requestedContextPolicy === 'smart' ||
        requestedContextPolicy === 'isolated' ||
        requestedContextPolicy === 'explicit'
          ? requestedContextPolicy
          : undefined;
      const requestedModel = payload['modelPreference'];
      if (
        ['run.start', 'message.send', 'input.append', 'plan.draft'].includes(type) &&
        requestedModel !== undefined &&
        (typeof requestedModel !== 'string' || requestedModel.length > 256)
      ) {
        rejectCommand(command, 'command_invalid', 'modelPreference must be a model identifier');
        return;
      }
      // The unchanged composer submits "auto" as a UI sentinel. It is not a
      // catalog identifier: leaving it on the wire makes default resolution
      // search for a literal model named auto and fail despite a usable model.
      const requestedModelId = typeof requestedModel === 'string' ? requestedModel.trim() : '';
      const modelPreference = requestedModelId === 'auto' ? '' : requestedModelId;
      const parameterOptions = modelParameterRequestSchema.safeParse({
        ...(payload['thinkingEffort'] !== undefined
          ? { thinkingEffort: payload['thinkingEffort'] }
          : {}),
        ...(payload['speedPreference'] !== undefined
          ? { speedPreference: payload['speedPreference'] }
          : {}),
        ...(payload['modelParameters'] !== undefined
          ? { modelParameters: payload['modelParameters'] }
          : {}),
        ...(payload['modelParameterProfileRevision'] !== undefined
          ? { modelParameterProfileRevision: payload['modelParameterProfileRevision'] }
          : {})
      });
      if (!parameterOptions.success) {
        rejectCommand(command, 'command_invalid', 'model parameters are invalid');
        return;
      }
      const permissionMode = payload['permissionMode'];
      if (
        ['run.start', 'message.send', 'input.append', 'plan.draft'].includes(type) &&
        permissionMode !== undefined &&
        permissionMode !== 'always_ask' &&
        permissionMode !== 'on_demand' &&
        permissionMode !== 'full_access'
      ) {
        rejectCommand(command, 'command_invalid', 'permissionMode is invalid');
        return;
      }
      const approvalMode =
        permissionMode === 'always_ask' ||
        permissionMode === 'on_demand' ||
        permissionMode === 'full_access'
          ? permissionMode
          : undefined;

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
        const submittedIntoExistingCollaboration = Boolean(collaborationId);
        let prompt = text(input['text']).trim();
        if (!prompt || Array.from(prompt).length > PROMPT_MAX_CHARS) {
          rejectCommand(
            command,
            'command_invalid',
            `input.text must be 1–${PROMPT_MAX_CHARS} characters`
          );
          return;
        }
        const officeReviews = await sealOfficeReviews(
          input['grants'] ?? payload['grants'],
          principal ? { tenantId: principal.user.tenantId, userId: principal.user.id } : null
        );
        if (officeReviews === null) {
          rejectCommand(
            command,
            'office_grant_invalid',
            'selected Document revision is invalid or stale'
          );
          return;
        }
        // The unchanged composer inserts `@Agent Name` but its tag parser
        // removes only `@Agent`, then omits the structured ID. Recover only
        // that provable truncation against the live installed-Agent catalog.
        // Existing message.send may answer waiting_input: recover only after
        // that path has had first claim on the message.
        const recoverComposerAgent = async (): Promise<boolean> => {
          const userText = text(input['userText']).trim();
          const firstTag = /^@[^\s/#]+(?=\s|$)/u.exec(userText)?.[0];
          if (
            selectedAgents?.length ||
            !principal ||
            !resolveComposerAgents ||
            !firstTag ||
            Array.from(userText).length > PROMPT_MAX_CHARS
          )
            return true;
          const visible = await resolveComposerAgents({
            tenantId: principal.user.tenantId,
            userId: principal.user.id
          });
          const matches = visible
            .filter(({ name }) => {
              const token = `@${name.trim()}`;
              return (
                name.includes(' ') &&
                userText.startsWith(token) &&
                /^\s/u.test(userText.slice(token.length))
              );
            })
            .sort((left, right) => right.name.length - left.name.length);
          const matched = matches[0];
          if (matched && matches[1]?.name.length === matched.name.length) {
            rejectCommand(command, 'agent_selection_ambiguous', 'Agent mention is ambiguous');
            return false;
          }
          if (matched) {
            const prefix = composerReferencePrefix(prompt, userText.slice(firstTag.length).trim());
            if (prefix === null) {
              rejectCommand(
                command,
                'agent_selection_unresolved',
                'Agent mention cannot be matched to the submitted prompt'
              );
              return false;
            }
            const recoveredPrompt = userText.slice(matched.name.trim().length + 1).trim();
            if (!recoveredPrompt) {
              rejectCommand(command, 'command_invalid', 'Agent request has no prompt');
              return false;
            }
            selectedAgents = [matched.id];
            prompt = `${prefix}${recoveredPrompt}`;
          }
          return true;
        };
        if (!submittedIntoExistingCollaboration && !(await recoverComposerAgent())) return;
        const selectedPlugins =
          payload['plugins'] === undefined ? undefined : entryPlanPlugins(payload['plugins']);
        const capabilityMode = payload['capabilityMode'];
        if (
          selectedPlugins === null ||
          (capabilityMode !== undefined && capabilityMode !== 'auto' && capabilityMode !== 'manual')
        ) {
          rejectCommand(command, 'command_invalid', 'invalid capability mode or plugins');
          return;
        }
        const pluginsRequested = Boolean(
          selectedPlugins?.collaborationPluginIds.length ||
          selectedPlugins?.agentOverrides.some(
            (entry) => entry.addPluginIds.length || entry.excludePluginIds.length
          )
        );
        if (pluginsRequested && !capabilityMode) {
          rejectCommand(
            command,
            'plugin_selection_requires_capability_mode',
            'explicit plugin selection requires a capability mode'
          );
          return;
        }
        // Explicit plugin choices require an immutable, pin-proven Agent plan
        // in either mode. Auto mode additionally seals every available pin.
        if (!collaborationId && pluginsRequested && !selectedAgents?.length) {
          rejectCommand(
            command,
            'plugin_selection_requires_agent',
            'selected plugins require a published Agent'
          );
          return;
        }
        if (!collaborationId) {
          // The unchanged frontend opens a new workspace with message.send;
          // run.start and message.send share the same session-bound, idempotent
          // first-turn admission. Existing scoped message.send still answers a
          // waiting_input run below.
          const requestedPurpose = text(payload['purpose']).trim();
          if (
            requestedPurpose &&
            !['general', 'conversion', 'automation'].includes(requestedPurpose)
          ) {
            rejectCommand(command, 'command_invalid', 'collaboration purpose is invalid');
            return;
          }
          const identity = principal
            ? `${principal.user.tenantId}:${principal.user.id}`
            : `trusted-local:${actorId}`;
          const requestDigest = createHash('sha256')
            .update(`${identity}:${text(payload['requestKey']).trim() || id}`)
            .digest('hex');
          const legacyId = `colb_${requestDigest.slice(0, 24)}`;
          const characters = Array.from(prompt);
          const title = characters.length > 42 ? `${characters.slice(0, 42).join('')}…` : prompt;
          const ensured = await service.ensureImplicitCollaboration(
            {
              collaborationId: newEntityId(),
              kind: 'group',
              purpose:
                requestedPurpose === 'conversion' || requestedPurpose === 'automation'
                  ? requestedPurpose
                  : 'general',
              title,
              ownerId: actorId
            },
            requestDigest,
            legacyId,
            principal ? { tenantId: principal.user.tenantId, workspaceId } : undefined
          );
          collaborationId = ensured.record.id;
          command.collaborationId = collaborationId;
        }
        const deniedSubmit = await gateAction(collaborationId, 'run.submit');
        if (deniedSubmit) {
          rejectCommand(command, 'forbidden', deniedSubmit);
          return;
        }
        if (
          type === 'message.send' &&
          principal &&
          options.decideSkillUpgrade &&
          parseSkillUpgradeDecision(prompt)
        ) {
          try {
            const sourceRun = (await service.listOuterRuns(collaborationId, 1))[0];
            if (!sourceRun) throw new Error('Skill upgrade collaboration run is missing');
            const posted = await service.postMessage({
              collaborationId,
              type: 'decision',
              authorType: 'human',
              authorId: actorId,
              content: prompt
            });
            if (posted.outcome !== 'posted') throw new Error(posted.reason);
            await options.decideSkillUpgrade({
              tenantId: principal.user.tenantId,
              userId: principal.user.id,
              collaborationId,
              content: prompt
            });
            ack(command, {
              accepted: true,
              created: true,
              collaborationId,
              inputId: posted.message.id,
              messageId: posted.message.id,
              requestedMode: 'queue',
              delivery: 'next_turn',
              status: 'applied',
              sourceRunId: sourceRun.id,
              targetRunId: sourceRun.id,
              createdAt: nowIso()
            });
          } catch (error) {
            rejectCommand(
              command,
              'skill_upgrade_refused',
              error instanceof Error ? error.message : 'Skill upgrade decision failed'
            );
          }
          return;
        }
        // message.send during a waiting_input run answers it instead of
        // opening a second task — that is the only steering our model defines.
        if (type === 'message.send') {
          const active = await service.listOuterRuns(collaborationId, 32);
          const waiting = active.find((run) => run.status === 'waiting_input');
          if (waiting) {
            if (officeReviews.length > 0) {
              rejectCommand(
                command,
                'office_grant_immutable',
                'selected Document cannot change a waiting run'
              );
              return;
            }
            if (selectedPlugins) {
              const admitted = await service.confirmedPluginAdmission(waiting);
              if (
                (admitted &&
                  (JSON.stringify(selectedPlugins) !== JSON.stringify(admitted.selection) ||
                    capabilityMode !== admitted.capabilityMode)) ||
                (!admitted && pluginsRequested)
              ) {
                rejectCommand(
                  command,
                  'plugin_selection_immutable',
                  'a waiting run cannot change its admitted plugin selection'
                );
                return;
              }
            }
            const answered = await service.submitInput(waiting.id, {
              authorId: actorId,
              ...(modelPreference ? { modelPreference } : {}),
              ...(parameterOptions.data.thinkingEffort
                ? { thinkingEffort: parameterOptions.data.thinkingEffort }
                : {}),
              ...(parameterOptions.data.speedPreference
                ? { speedPreference: parameterOptions.data.speedPreference }
                : {}),
              ...(parameterOptions.data.modelParameters
                ? { modelParameters: parameterOptions.data.modelParameters }
                : {}),
              ...(parameterOptions.data.modelParameterProfileRevision
                ? {
                    modelParameterProfileRevision:
                      parameterOptions.data.modelParameterProfileRevision
                  }
                : {}),
              answer: prompt
            });
            if (answered.outcome === 'rejected' && answered.reason === 'model-selection-mismatch') {
              rejectCommand(command, 'model_selection_refused', answered.reason);
              return;
            }
            if (answered.outcome === 'accepted') {
              kick();
              const inputId = `in_${answered.run.id}:a${answered.run.attemptCount}`;
              ack(command, {
                accepted: true,
                created: true,
                collaborationId,
                inputId,
                messageId: inputId,
                requestedMode: 'queue',
                delivery: 'next_turn',
                status: 'applied',
                sourceRunId: answered.run.id
              });
              return;
            }
          }
        }
        if (submittedIntoExistingCollaboration && !(await recoverComposerAgent())) return;
        if (pluginsRequested && !selectedAgents?.length) {
          rejectCommand(
            command,
            'plugin_selection_requires_agent',
            'selected plugins require a published Agent'
          );
          return;
        }
        const requestKey = text(payload['requestKey']).trim() || id;
        if (officeReviews.length > 0 && selectedAgents?.length && capabilityMode) {
          rejectCommand(
            command,
            'office_grant_plan_unsupported',
            'selected Document requires a direct collaboration run'
          );
          return;
        }
        if (selectedAgents?.length && (capabilityMode === 'manual' || capabilityMode === 'auto')) {
          const drafted = await service.draftPlan({
            collaborationId,
            requestKey,
            goal: prompt,
            agentIds: selectedAgents,
            plugins: selectedPlugins ?? { collaborationPluginIds: [], agentOverrides: [] },
            capabilityMode,
            ...(contextPolicy ? { contextPolicy } : {}),
            ...(runtimeMode ? { runtimeMode } : {}),
            ...(approvalMode ? { permissionMode: approvalMode } : {}),
            ...(modelPreference ? { modelPreference } : {}),
            ...(parameterOptions.data.thinkingEffort
              ? { thinkingEffort: parameterOptions.data.thinkingEffort }
              : {}),
            ...(parameterOptions.data.speedPreference
              ? { speedPreference: parameterOptions.data.speedPreference }
              : {}),
            ...(parameterOptions.data.modelParameters
              ? { modelParameters: parameterOptions.data.modelParameters }
              : {}),
            ...(parameterOptions.data.modelParameterProfileRevision
              ? {
                  modelParameterProfileRevision: parameterOptions.data.modelParameterProfileRevision
                }
              : {}),
            ...(principal
              ? {
                  principal: {
                    subjectKind: 'user' as const,
                    subjectId: principal.user.id,
                    source: 'ws-session'
                  }
                }
              : {})
          });
          if (drafted.outcome !== 'drafted') {
            rejectCommand(
              command,
              'plan_draft_rejected',
              `plugin plan rejected: ${drafted.reason}`
            );
            return;
          }
          const confirmed = await service.confirmPlan(
            collaborationId,
            {
              planId: drafted.plan.planId,
              planRevision: drafted.plan.planRevision,
              digest: drafted.plan.digest
            },
            principal
              ? { subjectKind: 'user', subjectId: principal.user.id, source: 'ws-session' }
              : null
          );
          if (confirmed.outcome !== 'confirmed') {
            rejectCommand(
              command,
              'confirmation_invalid',
              `plugin plan confirmation rejected: ${confirmed.reason}`
            );
            return;
          }
          kick();
          ack(command, {
            collaborationId,
            runId: confirmed.run.id,
            run: await projectedLegacyRunView(service, confirmed.run)
          });
          return;
        }
        // E01: WS run.start derives the outer principal from the
        // upgrade-arbitrated session on the socket — a claimed identity in
        // the command payload is never consulted.
        const submitted = await service.submitRun({
          collaborationId,
          requestKey,
          prompt,
          ...(officeReviews.length ? { officeReviews } : {}),
          ...(modelPreference ? { modelPreference } : {}),
          ...(parameterOptions.data.thinkingEffort
            ? { thinkingEffort: parameterOptions.data.thinkingEffort }
            : {}),
          ...(parameterOptions.data.speedPreference
            ? { speedPreference: parameterOptions.data.speedPreference }
            : {}),
          ...(parameterOptions.data.modelParameters
            ? { modelParameters: parameterOptions.data.modelParameters }
            : {}),
          ...(parameterOptions.data.modelParameterProfileRevision
            ? { modelParameterProfileRevision: parameterOptions.data.modelParameterProfileRevision }
            : {}),
          ...(approvalMode ? { approvalMode } : {}),
          ...(contextPolicy ? { contextPolicy } : {}),
          ...(runtimeMode ? { runtimeMode } : {}),
          ...(selectedAgents ? { agents: selectedAgents } : {}),
          ...(principal
            ? {
                principal: {
                  subjectKind: 'user' as const,
                  subjectId: principal.user.id,
                  source: 'ws-session'
                }
              }
            : {})
        });
        if (submitted.outcome === 'conflict') {
          rejectCommand(
            command,
            'request_conflict',
            'request key already used with a different prompt'
          );
          return;
        }
        if (submitted.outcome === 'rejected-model') {
          rejectCommand(command, 'model_selection_refused', submitted.reason);
          return;
        }
        if (submitted.outcome === 'rejected-agents') {
          rejectCommand(
            command,
            'command_invalid',
            'agentIds must list 2–8 unique agent ids when present'
          );
          return;
        }
        if (submitted.outcome === 'rejected-plugin-plan') {
          rejectCommand(
            command,
            'plugin_plan_required',
            'published Agent plugins require a confirmed entry plan'
          );
          return;
        }
        kick();
        // The run snapshot in the ack primes the legacy client immediately;
        // durable events carry further transitions.
        ack(command, {
          collaborationId,
          runId: submitted.run.id,
          run: await projectedLegacyRunView(service, submitted.run)
        });
        return;
      }

      const runCommand = RUN_COMMANDS[type];
      if (runCommand) {
        const runId = text(envelope['runId']).trim();
        if (!collaborationId || !runId) {
          rejectCommand(command, 'command_invalid', 'collaboration and run scope required');
          return;
        }
        const deniedCommand = await gateAction(collaborationId, 'run.command');
        if (deniedCommand) {
          rejectCommand(command, 'forbidden', deniedCommand);
          return;
        }
        const existing = await service.getOuterRun(runId);
        if (!existing || existing.collaborationId !== collaborationId) {
          rejectCommand(command, 'run_not_found', 'no such run in this collaboration');
          return;
        }
        const outcome = await service.command(runId, runCommand);
        if (outcome.outcome !== 'accepted') {
          rejectCommand(command, outcome.reason, `run command ${runCommand} rejected`);
          return;
        }
        kick();
        const view = await projectedLegacyRunView(service, outcome.run);
        ack(command, {
          collaborationId,
          runId,
          state: outcome.run.status,
          presentation: view['presentation'],
          run: view,
          updatedAt: outcome.run.updatedAt.toISOString()
        });
        return;
      }

      if (type === 'input.provide' || type === 'approval.decide') {
        const runId = text(envelope['runId']).trim();
        if (!collaborationId || !runId) {
          rejectCommand(command, 'command_invalid', 'collaboration and run scope required');
          return;
        }
        const deniedInput = await gateAction(collaborationId, 'run.input');
        if (deniedInput) {
          rejectCommand(command, 'forbidden', deniedInput);
          return;
        }
        const interactionId = text(payload['interactionId']).trim();
        const expectedVersion = payload['expectedVersion'];
        if (
          !interactionId ||
          interactionId.length > 64 ||
          !Number.isSafeInteger(expectedVersion) ||
          (expectedVersion as number) < 0
        ) {
          rejectCommand(
            command,
            'command_invalid',
            'interactionId and a valid expectedVersion are required'
          );
          return;
        }
        const target = await service.getOuterRun(runId);
        if (!target || target.collaborationId !== collaborationId) {
          rejectCommand(command, 'run_not_found', 'no such run in this collaboration');
          return;
        }
        if (type === 'input.provide') {
          const answer = text(payload['answer']);
          if (!answer.trim() || Array.from(answer).length > PROMPT_MAX_CHARS) {
            rejectCommand(
              command,
              'command_invalid',
              `answer must be 1–${PROMPT_MAX_CHARS} characters`
            );
            return;
          }
          const provided = await service.submitInput(runId, {
            authorId: actorId,
            answer,
            interactionId,
            expectedVersion: expectedVersion as number
          });
          if (provided.outcome !== 'accepted') {
            rejectCommand(
              command,
              provided.reason === 'input-mismatch'
                ? 'input_expected_run_mismatch'
                : 'input_not_expected',
              `input.provide rejected: ${provided.reason}`
            );
            return;
          }
          kick();
          ack(command, { accepted: true, collaborationId, runId }, runId);
          return;
        }
        const approved = payload['approved'];
        if (typeof approved !== 'boolean') {
          rejectCommand(command, 'command_invalid', 'approved must be a boolean');
          return;
        }
        const decided = await service.decideApproval(runId, {
          authorId: actorId,
          approved,
          interactionId,
          expectedVersion: expectedVersion as number,
          decisionKey: text(payload['decisionKey']),
          decisionDigest: text(payload['decisionDigest'])
        });
        if (decided.outcome !== 'accepted') {
          rejectCommand(
            command,
            decided.reason === 'approval-mismatch'
              ? 'approval_decision_mismatch'
              : 'approval_not_expected',
            `approval.decide rejected: ${decided.reason}`
          );
          return;
        }
        kick();
        ack(command, { accepted: true, collaborationId, runId }, runId);
        return;
      }

      if (type === 'input.append') {
        if (!collaborationId) {
          rejectCommand(command, 'command_invalid', 'collaboration scope required');
          return;
        }
        const deniedAppend = await gateAction(collaborationId, 'run.input');
        if (deniedAppend) {
          rejectCommand(command, 'forbidden', deniedAppend);
          return;
        }
        const mode = text(payload['mode']);
        const source = text(payload['source']) || 'composer';
        const clientMessageId = text(payload['clientMessageId']);
        const appendInput = asRecord(payload['input']);
        const appendText = text(appendInput['text']).trim();
        const officeReviews = await sealOfficeReviews(
          appendInput['grants'],
          principal ? { tenantId: principal.user.tenantId, userId: principal.user.id } : null
        );
        if (officeReviews === null) {
          rejectCommand(
            command,
            'office_grant_invalid',
            'selected Document revision is invalid or stale'
          );
          return;
        }
        const expectedRunId = text(envelope['runId']).trim();
        if (
          !['steer', 'queue', 'auto'].includes(mode) ||
          !['composer', 'form', 'meeting_transcript', 'meeting_end'].includes(source) ||
          !appendText ||
          Array.from(appendText).length > PROMPT_MAX_CHARS ||
          clientMessageId.length > 256 ||
          (mode === 'steer' && !expectedRunId)
        ) {
          rejectCommand(command, 'collaboration_input_invalid', 'invalid input.append payload');
          return;
        }
        const selectedPlugins =
          payload['plugins'] === undefined ? undefined : entryPlanPlugins(payload['plugins']);
        const capabilityMode = payload['capabilityMode'];
        if (
          selectedPlugins === null ||
          (capabilityMode !== undefined && capabilityMode !== 'auto' && capabilityMode !== 'manual')
        ) {
          rejectCommand(command, 'command_invalid', 'invalid capability mode or plugins');
          return;
        }
        const pluginsRequested = Boolean(
          selectedPlugins?.collaborationPluginIds.length ||
          selectedPlugins?.agentOverrides.some(
            (entry) => entry.addPluginIds.length || entry.excludePluginIds.length
          )
        );
        if (pluginsRequested && !capabilityMode) {
          rejectCommand(
            command,
            'plugin_selection_requires_capability_mode',
            'explicit plugin selection requires a capability mode'
          );
          return;
        }
        const receipt = (
          run: OuterRunRecord,
          requestedMode: string,
          delivery: string,
          status: string,
          messageId: string,
          created: boolean
        ): Record<string, unknown> => ({
          accepted: true,
          created,
          collaborationId,
          inputId: messageId,
          messageId,
          ...(clientMessageId ? { clientMessageId } : {}),
          requestedMode,
          delivery,
          status,
          sourceRunId: run.id,
          targetRunId: run.id,
          createdAt: nowIso()
        });
        // Steering is defined exactly for a durably waiting run; anything
        // mid-flight is honestly refused instead of pretending to interject.
        const waitingTarget = async (): Promise<OuterRunRecord | null> => {
          if (mode === 'steer') {
            const target = await service.getOuterRun(expectedRunId);
            return target && target.collaborationId === collaborationId ? target : null;
          }
          const active = await service.listOuterRuns(collaborationId, 32);
          return (
            active.find(
              (run) => run.status === 'waiting_input' && run.waiting?.kind !== 'approval'
            ) ?? null
          );
        };
        const target = await waitingTarget();
        if (target && target.status === 'waiting_input' && target.waiting?.kind !== 'approval') {
          if (officeReviews.length > 0) {
            rejectCommand(
              command,
              'office_grant_immutable',
              'selected Document cannot change a waiting run'
            );
            return;
          }
          if (selectedPlugins || capabilityMode) {
            const admitted = await service.confirmedPluginAdmission(target);
            if (
              !admitted ||
              (selectedPlugins &&
                JSON.stringify(selectedPlugins) !== JSON.stringify(admitted.selection)) ||
              (capabilityMode && capabilityMode !== admitted.capabilityMode)
            ) {
              rejectCommand(
                command,
                'plugin_selection_immutable',
                'a waiting run cannot change its admitted plugin selection'
              );
              return;
            }
          }
          const answered = await service.submitInput(target.id, {
            authorId: actorId,
            ...(modelPreference ? { modelPreference } : {}),
            ...(parameterOptions.data.thinkingEffort
              ? { thinkingEffort: parameterOptions.data.thinkingEffort }
              : {}),
            ...(parameterOptions.data.speedPreference
              ? { speedPreference: parameterOptions.data.speedPreference }
              : {}),
            ...(parameterOptions.data.modelParameters
              ? { modelParameters: parameterOptions.data.modelParameters }
              : {}),
            ...(parameterOptions.data.modelParameterProfileRevision
              ? {
                  modelParameterProfileRevision: parameterOptions.data.modelParameterProfileRevision
                }
              : {}),
            answer: appendText
          });
          if (answered.outcome === 'rejected' && answered.reason === 'model-selection-mismatch') {
            rejectCommand(command, 'model_selection_refused', answered.reason);
            return;
          }
          if (answered.outcome === 'accepted') {
            kick();
            const messageId =
              answered.messageId ?? `in_${answered.run.id}:a${answered.run.attemptCount}`;
            ack(
              command,
              receipt(
                answered.run,
                mode,
                mode === 'steer' ? 'next_step' : 'next_turn',
                'applied',
                messageId,
                true
              ),
              answered.run.id
            );
            return;
          }
        }
        if (mode === 'steer') {
          rejectCommand(
            command,
            'input_not_steerable',
            'target run is not waiting for input; mid-flight steering is not defined'
          );
          return;
        }
        // queue/auto with no waiting run promotes the input into a new run —
        // the same admission path as message.send.
        const deniedSubmit = await gateAction(collaborationId, 'run.submit');
        if (deniedSubmit) {
          rejectCommand(command, 'forbidden', deniedSubmit);
          return;
        }
        if (pluginsRequested && !selectedAgents?.length) {
          rejectCommand(
            command,
            'plugin_selection_requires_agent',
            'selected plugins require a published Agent'
          );
          return;
        }
        const requestKey = clientMessageId || id;
        if (officeReviews.length > 0 && selectedAgents?.length && capabilityMode) {
          rejectCommand(
            command,
            'office_grant_plan_unsupported',
            'selected Document requires a direct collaboration run'
          );
          return;
        }
        if (selectedAgents?.length && (capabilityMode === 'manual' || capabilityMode === 'auto')) {
          const drafted = await service.draftPlan({
            collaborationId,
            requestKey,
            goal: appendText,
            agentIds: selectedAgents,
            plugins: selectedPlugins ?? { collaborationPluginIds: [], agentOverrides: [] },
            capabilityMode,
            ...(contextPolicy ? { contextPolicy } : {}),
            ...(runtimeMode ? { runtimeMode } : {}),
            ...(approvalMode ? { permissionMode: approvalMode } : {}),
            ...(modelPreference ? { modelPreference } : {}),
            ...(parameterOptions.data.thinkingEffort
              ? { thinkingEffort: parameterOptions.data.thinkingEffort }
              : {}),
            ...(parameterOptions.data.speedPreference
              ? { speedPreference: parameterOptions.data.speedPreference }
              : {}),
            ...(parameterOptions.data.modelParameters
              ? { modelParameters: parameterOptions.data.modelParameters }
              : {}),
            ...(parameterOptions.data.modelParameterProfileRevision
              ? {
                  modelParameterProfileRevision: parameterOptions.data.modelParameterProfileRevision
                }
              : {}),
            ...(principal
              ? {
                  principal: {
                    subjectKind: 'user' as const,
                    subjectId: principal.user.id,
                    source: 'ws-session'
                  }
                }
              : {})
          });
          if (drafted.outcome !== 'drafted') {
            rejectCommand(
              command,
              'plan_draft_rejected',
              `plugin plan rejected: ${drafted.reason}`
            );
            return;
          }
          const confirmed = await service.confirmPlan(
            collaborationId,
            {
              planId: drafted.plan.planId,
              planRevision: drafted.plan.planRevision,
              digest: drafted.plan.digest
            },
            principal
              ? { subjectKind: 'user', subjectId: principal.user.id, source: 'ws-session' }
              : null
          );
          if (confirmed.outcome !== 'confirmed') {
            rejectCommand(
              command,
              'confirmation_invalid',
              `plugin plan confirmation rejected: ${confirmed.reason}`
            );
            return;
          }
          kick();
          const messageId = `in_${confirmed.run.id}:a${confirmed.run.attemptCount}`;
          ack(
            command,
            receipt(confirmed.run, mode, 'next_turn', 'promoted', messageId, true),
            confirmed.run.id
          );
          return;
        }
        const submitted = await service.submitRun({
          collaborationId,
          requestKey,
          prompt: appendText,
          ...(officeReviews.length ? { officeReviews } : {}),
          ...(selectedAgents ? { agents: selectedAgents } : {}),
          ...(modelPreference ? { modelPreference } : {}),
          ...(parameterOptions.data.thinkingEffort
            ? { thinkingEffort: parameterOptions.data.thinkingEffort }
            : {}),
          ...(parameterOptions.data.speedPreference
            ? { speedPreference: parameterOptions.data.speedPreference }
            : {}),
          ...(parameterOptions.data.modelParameters
            ? { modelParameters: parameterOptions.data.modelParameters }
            : {}),
          ...(parameterOptions.data.modelParameterProfileRevision
            ? { modelParameterProfileRevision: parameterOptions.data.modelParameterProfileRevision }
            : {}),
          ...(approvalMode ? { approvalMode } : {}),
          ...(contextPolicy ? { contextPolicy } : {}),
          ...(runtimeMode ? { runtimeMode } : {}),
          ...(principal
            ? {
                principal: {
                  subjectKind: 'user' as const,
                  subjectId: principal.user.id,
                  source: 'ws-session'
                }
              }
            : {})
        });
        if (submitted.outcome === 'conflict') {
          rejectCommand(
            command,
            'request_conflict',
            'request key already used with a different prompt'
          );
          return;
        }
        if (submitted.outcome === 'rejected-model') {
          rejectCommand(command, 'model_selection_refused', submitted.reason);
          return;
        }
        if (submitted.outcome === 'rejected-agents') {
          rejectCommand(command, 'command_invalid', 'invalid agent set');
          return;
        }
        if (submitted.outcome === 'rejected-plugin-plan') {
          rejectCommand(
            command,
            'plugin_plan_required',
            'published Agent plugins require a confirmed entry plan'
          );
          return;
        }
        kick();
        const messageId = `in_${submitted.run.id}:a${submitted.run.attemptCount}`;
        ack(
          command,
          receipt(
            submitted.run,
            mode,
            'next_turn',
            'promoted',
            messageId,
            submitted.outcome === 'created'
          ),
          submitted.run.id
        );
        return;
      }

      if (type === 'plan.draft' || type === 'plan.get' || type === 'plan.confirm') {
        if (!collaborationId) {
          rejectCommand(command, 'command_invalid', 'collaboration scope required');
          return;
        }
        const refOf = (value: unknown): EntryPlanRef | null => {
          const record = asRecord(value);
          const planId = text(record['planId']).trim();
          const planRevision = record['planRevision'];
          const digest = text(record['digest']);
          if (
            !planId ||
            planId.length > 64 ||
            !Number.isSafeInteger(planRevision) ||
            (planRevision as number) < 1 ||
            (planRevision as number) > 1_000_000 ||
            !/^sha256:[0-9a-f]{64}$/.test(digest)
          )
            return null;
          return { planId, planRevision: planRevision as number, digest };
        };
        const planView = (plan: {
          planId: string;
          planRevision: number;
          digest: string;
          supersedes: EntryPlanRef | null;
          createdAt: Date;
          content: Record<string, unknown>;
        }): Record<string, unknown> => ({
          ref: { planId: plan.planId, planRevision: plan.planRevision, digest: plan.digest },
          supersedes: plan.supersedes,
          createdAt: plan.createdAt.toISOString(),
          content: plan.content
        });
        if (type === 'plan.get') {
          const ref = refOf(payload['ref']);
          if (!ref) {
            rejectCommand(command, 'command_invalid', 'invalid plan ref');
            return;
          }
          const found = await service.getPlan(collaborationId, ref);
          if (found.outcome !== 'found') {
            rejectCommand(command, 'plan_not_found', `plan.get rejected: ${found.reason}`);
            return;
          }
          ack(command, { plan: planView(found.plan) });
          return;
        }
        const deniedPlan = await gateAction(collaborationId, 'run.submit');
        if (deniedPlan) {
          rejectCommand(command, 'forbidden', deniedPlan);
          return;
        }
        if (type === 'plan.draft') {
          const selectedPlugins =
            payload['plugins'] === undefined ? undefined : entryPlanPlugins(payload['plugins']);
          if (
            selectedPlugins === null ||
            (payload['capabilityMode'] !== undefined &&
              payload['capabilityMode'] !== 'auto' &&
              payload['capabilityMode'] !== 'manual') ||
            (payload['thinkingEffort'] !== undefined &&
              !['low', 'standard', 'high'].includes(String(payload['thinkingEffort']))) ||
            (payload['speedPreference'] !== undefined &&
              !['fast', 'balanced', 'stable'].includes(String(payload['speedPreference'])))
          ) {
            rejectCommand(command, 'command_invalid', 'invalid plan preferences or plugins');
            return;
          }
          const requestKey = text(payload['requestKey']).trim() || id;
          const goal = text(payload['goal']).trim();
          if (!goal || Array.from(goal).length > PROMPT_MAX_CHARS) {
            rejectCommand(
              command,
              'command_invalid',
              `goal must be 1–${PROMPT_MAX_CHARS} characters`
            );
            return;
          }
          const expectedRaw = payload['expected'];
          const expected = expectedRaw === undefined ? undefined : refOf(expectedRaw);
          if (expectedRaw !== undefined && !expected) {
            rejectCommand(command, 'command_invalid', 'invalid expected plan ref');
            return;
          }
          const permissionMode = text(payload['permissionMode']);
          const agentIdsRaw = payload['agentIds'];
          const knowledgeGrantsRaw = payload['knowledgeGrants'];
          const attachmentIdsRaw = payload['attachmentIds'];
          const validIds = (value: unknown): boolean =>
            value === undefined ||
            (Array.isArray(value) &&
              value.every((item) => typeof item === 'string' && item.trim().length > 0) &&
              new Set(value).size === value.length);
          if (
            !validIds(agentIdsRaw) ||
            !validIds(attachmentIdsRaw) ||
            (knowledgeGrantsRaw !== undefined &&
              (!Array.isArray(knowledgeGrantsRaw) ||
                knowledgeGrantsRaw.some(
                  (item) => !item || typeof item !== 'object' || Array.isArray(item)
                )))
          ) {
            rejectCommand(command, 'command_invalid', 'invalid plan resource selections');
            return;
          }
          const drafted = await service.draftPlan({
            collaborationId,
            ...(principal
              ? {
                  principal: {
                    subjectKind: 'user' as const,
                    subjectId: principal.user.id,
                    source: 'ws-session'
                  }
                }
              : {}),
            ...(selectedPlugins ? { plugins: selectedPlugins } : {}),
            ...(payload['capabilityMode'] === 'auto' || payload['capabilityMode'] === 'manual'
              ? { capabilityMode: payload['capabilityMode'] }
              : {}),
            requestKey,
            goal,
            ...(expected ? { expected } : {}),
            ...(contextPolicy ? { contextPolicy } : {}),
            ...(runtimeMode ? { runtimeMode } : {}),
            ...(Array.isArray(agentIdsRaw)
              ? {
                  agentIds: agentIdsRaw.map((value) => text(value).trim()).filter(Boolean)
                }
              : {}),
            ...(permissionMode &&
            ['always_ask', 'on_demand', 'full_access'].includes(permissionMode)
              ? { permissionMode: permissionMode as 'always_ask' | 'on_demand' | 'full_access' }
              : {}),
            ...(modelPreference ? { modelPreference } : {}),
            ...(parameterOptions.data.thinkingEffort
              ? { thinkingEffort: parameterOptions.data.thinkingEffort }
              : {}),
            ...(parameterOptions.data.speedPreference
              ? { speedPreference: parameterOptions.data.speedPreference }
              : {}),
            ...(parameterOptions.data.modelParameters
              ? { modelParameters: parameterOptions.data.modelParameters }
              : {}),
            ...(parameterOptions.data.modelParameterProfileRevision
              ? {
                  modelParameterProfileRevision: parameterOptions.data.modelParameterProfileRevision
                }
              : {}),
            ...(Array.isArray(knowledgeGrantsRaw)
              ? { knowledgeGrants: knowledgeGrantsRaw.map(asRecord) }
              : {}),
            ...(Array.isArray(attachmentIdsRaw)
              ? {
                  attachmentIds: attachmentIdsRaw.map((value) => text(value).trim()).filter(Boolean)
                }
              : {})
          });
          if (drafted.outcome !== 'drafted') {
            rejectCommand(command, 'plan_draft_rejected', `plan.draft rejected: ${drafted.reason}`);
            return;
          }
          ack(command, { plan: planView(drafted.plan), created: drafted.created });
          return;
        }
        // plan.confirm: binds the revision to exactly one run (idempotent).
        const ref = refOf(payload['ref']);
        if (!ref) {
          rejectCommand(command, 'command_invalid', 'invalid plan ref');
          return;
        }
        const confirmed = await service.confirmPlan(
          collaborationId,
          ref,
          principal
            ? {
                subjectKind: 'user' as const,
                subjectId: principal.user.id,
                source: 'ws-session'
              }
            : null
        );
        if (confirmed.outcome !== 'confirmed') {
          rejectCommand(
            command,
            ['plan-not-found', 'plan-run-missing'].includes(confirmed.reason)
              ? 'plan_not_found'
              : 'confirmation_invalid',
            `plan.confirm rejected: ${confirmed.reason}`
          );
          return;
        }
        kick();
        ack(
          command,
          {
            accepted: true,
            created: confirmed.created,
            ref: {
              planId: confirmed.plan.planId,
              planRevision: confirmed.plan.planRevision,
              digest: confirmed.plan.digest
            },
            collaborationId,
            runId: confirmed.run.id,
            mainThreadId: `${collaborationId}:main`,
            state: confirmed.run.status
          },
          confirmed.run.id
        );
        return;
      }

      if (type === 'context.compact') {
        if (!collaborationId) {
          rejectCommand(command, 'command_invalid', 'collaboration scope required');
          return;
        }
        const deniedCompact = await gateAction(collaborationId, 'run.command');
        if (deniedCompact) {
          rejectCommand(command, 'forbidden', deniedCompact);
          return;
        }
        const compacted = await service.compactContext(collaborationId);
        if (compacted.outcome !== 'compacted') {
          rejectCommand(
            command,
            compacted.reason === 'collaboration-missing'
              ? 'collaboration_not_found'
              : 'context_unavailable',
            compacted.reason
          );
          return;
        }
        ack(command, {
          accepted: true,
          collaborationId,
          cycleId: compacted.cycleId,
          created: compacted.created,
          memoryStatus: compacted.memoryStatus
        });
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

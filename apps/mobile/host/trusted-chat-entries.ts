/**
 * Trusted-bundle chat entries (phase 5d, 2026-10-23).
 *
 * SAME OWNERS as the desktop personal-local composition, no second admission
 * or execution authority: the bundle runs the REAL `SessionService` and the
 * REAL `SqliteSessionAdmission` from `@keeco/session` over the ONE
 * `MobileSqliteDriver` the identity authority claimed and the SAME stores
 * the phase 5b slice opened — and, since the 5d execution increment, the
 * REAL execution stack beside them, composed exactly like
 * `apps/api/src/local-entry.ts`'s personal-local lane:
 *
 *  - `createPersonalLocalModelTarget` — the model ExecutionTarget whose
 *    client is the dispatch chain over the SAME catalog/credential resolver
 *    the settings entries own (model → route → provider → baseUrl + sealed
 *    key re-resolved per call; fail-closed, no echo fallback); since the 5d
 *    enterprise increment the SAME target FEDERATES enterprise models: the
 *    desktop local-entry's `composeClient` seam wraps the local client with
 *    the shared `LocalConnectedModels` registrar over the SAME account-
 *    connection links/credentials the `account.connection.*` entries drive,
 *    so a `connected/…` identifier dispatches through the real device-model
 *    wire (per-call connection + credential re-resolution, semantic digest
 *    verification, a remote 401 finishing the durable connection) —
 *    enterprise models run with NO personal provider key at all;
 *  - `createPersonalLocalSubmissionResolver` — the REAL
 *    `ExecutionBindingAuthority` sealing bindings at accept time over the
 *    live owner's identity facts; its `modelAuthority` seam wraps the local
 *    authority with the SAME registrar (connected/ resolution plus the
 *    preferred-enterprise default when no personal default resolves),
 *    exactly the desktop composition;
 *  - `AgentRunService` over the SAME `SqliteRunStore`, driving the legacy
 *    ledger loop (driver state machine, lease renewal, model-call intents)
 *    with `authority: 'personal-local'`;
 *  - `createAgentRunSessionExecutionPort` — admission → `submit`, so a
 *    session input becomes a durable Run through the one ledger;
 *  - `createPersonalLocalSessionLoop` — SessionAdvance + SessionScheduler as
 *    the schedule phase of the single-flight pump over
 *    `createSqliteRunFactsPort` (the same SQLite run-ledger twin the desktop
 *    reads through `SqliteRunLedgerPort`);
 *  - US06 previews: the service's `onSessionModelDelta` publishes through
 *    the ONE shared `sessionModelDeltaToPreviewFrame` mapping into the
 *    `SessionPreviewHub` (incremental assistant text before settlement; the
 *    committed projection repairs missed frames).
 *
 * The run service composes LAZILY (first submission), like the desktop's
 * `resolveAgent`: before bootstrap the port keeps refusing `missing_service`
 * — the honest pre-execution verdict, never a fabricated accept.
 *
 * Honest boundaries of this runtime, enforced by what is NOT composed: no
 * governance (quota/usage are Node-only; the plain dispatch client runs),
 * no tools/skills/plugins (the target is model-only), no harness/graph lane
 * (legacy driver only), no title generation. Streaming model HTTP runs on
 * the native bounded transport through the realm standard facilities.
 */
import {
  SqliteSessionAdmission,
  SqliteAdmissionRunPort,
  SqliteProjects,
  SessionService,
  SessionPreviewHub,
  SessionEventReader,
  SessionItemProjection,
  answerContinuationOf,
  type SessionAdmissionStore,
  type SessionActorRef,
  type SessionExecutionPort,
  type ServiceSubmitResult
} from '@keeco/session/portable';
import { sessionSubmissionRequestSchema } from '@keeco/contracts/session-inputs';
import { AgentRunService } from '@keeco/agent-runtime/portable';
import {
  createPersonalLocalModelTarget,
  createPersonalLocalSubmissionResolver,
  createAgentRunSessionExecutionPort,
  createPersonalLocalSessionLoop,
  createSqliteRunFactsPort,
  sessionModelDeltaToPreviewFrame,
  modelAuthorityOf,
  LocalConnectedModels,
  type PersonalLocalExecutionPump
} from '@keeco/execution-plane/portable';
import { TenantScopeModelAccessPolicy } from '@keeco/model-gateway/portable';
import { SqliteRunLedgerPort } from '@keeco/plugin-platform/portable';
import type { SqliteAccountConnections, SqliteDeviceTrustStore } from '@keeco/identity/portable';

import { TrustedEntryFailure, type TrustedEntryHandler } from './trusted-engine-core.js';
import type { MobileSqliteDriver } from './sqlite-driver.js';
import type { TrustedAccountView } from './trusted-entries.js';
import type { TrustedSessionStores } from './trusted-session-entries.js';

/**
 * The trusted domain's typed session-read refusal — desktop `readRole` parity.
 * A missing or tombstoned row answers 404 `session_not_found`; a row owned by
 * another user answers 403 `permission_denied`. Crossing as the entry's OWN
 * result verdict (never a generic `trusted_entry_failed` throw) lets the
 * transport answer the SAME status and code the desktop session routes do,
 * so the shared reader takes its revoked-stop path instead of retrying a
 * 503 transport failure forever. NOT every refusal means revoked: the code
 * distinguishes them exactly like the desktop wire.
 */
export interface TrustedSessionReadRefusal {
  ok: false;
  code: 'session_not_found' | 'permission_denied';
  status: 404 | 403;
  message: string;
}

/** One honest refusal value per verdict, shared by every owner read below. */
const sessionNotFound = (): TrustedSessionReadRefusal => ({
  ok: false,
  code: 'session_not_found',
  status: 404,
  message: '会话不存在。'
});
const sessionForbidden = (): TrustedSessionReadRefusal => ({
  ok: false,
  code: 'permission_denied',
  status: 403,
  message: '无权访问该会话。'
});

/** Narrow an unknown read result to the typed refusal verdict. */
const isSessionReadRefusal = (value: unknown): value is TrustedSessionReadRefusal =>
  typeof value === 'object' &&
  value !== null &&
  (value as Record<string, unknown>)['ok'] === false;

/** The session row type every owner read below shares (null already split). */
type TrustedSessionRecord = NonNullable<
  Awaited<ReturnType<TrustedSessionStores['sessions']['getSession']>>
>;

/**
 * The enterprise connection lane's OWNERS, handed to the chat composition so
 * it federates enterprise models through the SAME links/credentials the
 * `account.connection.*` entries drive — the mobile twin of the desktop
 * local-entry's `LocalConnectedModels` construction (links + deviceTrust +
 * live actor). Pure reference passing: no credential data is copied, and the
 * registrar re-resolves the live actor and connection rows on every call.
 */
export interface TrustedEnterpriseConnections {
  readonly links: SqliteAccountConnections;
  readonly credentials: SqliteDeviceTrustStore;
}

/** The chat lane opened on the same driver (admission + REAL execution). */
export interface TrustedChatServices {
  readonly admission: SessionAdmissionStore;
  readonly service: SessionService;
  /** US06 transient preview frames; the bridge subscription lane reads here. */
  readonly previewHub: SessionPreviewHub;
  /** The single-flight execution loop (schedule → recover → dispatch). */
  readonly pump: PersonalLocalExecutionPump;
  /** Arm the execution lane (interval + first kick) once the owner is live. */
  readonly begin: () => void;
  /**
   * The SAME session stores the composition runs over — the catalog service
   * the model-authority entries (next increment) read the authorized
   * execution catalog and the personal default through.
   */
  readonly stores: TrustedSessionStores;
  /**
   * The shared enterprise connected-models registrar over the SAME
   * connection links/credentials, or null on a host without the AAD secrets
   * face (there is then no honest enterprise credential path and the lane
   * composes personal-local only — never a degraded stand-in).
   */
  readonly connectedModels: LocalConnectedModels | null;
  /**
   * Synchronous close-time FENCE (R6 ordering): refuses to compose a NEW run
   * service, and — when one exists — starts the AgentRunService
   * process-shutdown fence, whose synchronous part sets the service's
   * closing flag (no new claim can be admitted) and aborts every inflight
   * dispatch controller with PROCESS_SHUTDOWN_ABORT. A service still under
   * single-flight construction is fenced too. The returned promise is what
   * `quiesce` later awaits. The engine MUST call this BEFORE disposing the
   * realm transport AND before clearing any identity/store ownership, so
   * aborted HTTP continuations already see the shutdown authority and an
   * in-flight revalidation cannot misread the closing realm as revoked.
   */
  readonly fence: () => Promise<void>;
  /**
   * Close-time quiescence AFTER `fence`: stop the admission ticks, wait out
   * the in-flight single-flight pass, then await the fenced run service's
   * dispatch chains (`pump.stop` alone never owns those background tasks).
   * No Run is marked canceled — unfinished leases stay recovery-owned for
   * the next engine over the same durable ledger. No SQLite resource is
   * released here; the caller owns that ordering.
   */
  readonly quiesce: () => Promise<void>;
  /**
   * The cross-ABI event lane: ONE poll merges the DURABLE event page (cursor
   * paging, owner access, same reader the desktop serves) with the BOUNDED
   * preview tail (live assistant text before settlement). A session that is
   * missing/foreign for this owner answers the typed refusal (desktop
   * readRole parity — see `TrustedSessionReadRefusal`), never null. The
   * mobile collaborationRuntime adapter dedups previews by frame identity
   * and replays from durable events.
   */
  readonly pollEvents: (input: {
    sessionId: string;
    cursor?: string;
    previewSeq?: number;
    limit?: number;
    /** Stream-lane start: mint the cursor AT the durable head (no replay). */
    from?: 'head';
  }) => Promise<
    | {
        events: readonly unknown[];
        cursor: string;
        resyncRequired: boolean;
        policyRevision: number;
        /** Oldest-first bounded batch; nextPreviewSeq covers ONLY these frames. */
        previews: readonly { seq: number; frame: unknown }[];
        nextPreviewSeq: number;
        /** More frames remain past the batch — poll again immediately. */
        previewPending: boolean;
        /** Ring overflow past the cursor: resync from the committed projection. */
        previewsTruncated: boolean;
      }
    | TrustedSessionReadRefusal
  >;
  /**
   * The authoritative session page (GET /api/v1/sessions/:id semantics): the
   * SAME store/admission owners the desktop reads, shaped to the shared
   * SessionDetail view — owner role, live run, pending/after inputs, event
   * head. Missing/foreign sessions answer the typed refusal.
   */
  readonly readDetail: (input: {
    sessionId: string;
    afterInputSeq?: number;
    limit?: number;
    pendingOnly?: boolean;
  }) => Promise<
    | {
        session: Record<string, unknown>;
        role: string;
        liveRun: { runId: string; status: string } | null;
        inputs: readonly unknown[];
        hasMoreInputs: boolean;
        eventHead: number;
      }
    | TrustedSessionReadRefusal
  >;
  /**
   * The semantic timeline page (GET /api/v1/sessions/:id/items semantics):
   * projection advance BEFORE the read (items must never trail the log the
   * client just paged through), then the SAME reader page with a resumable
   * cursor. Missing/foreign sessions answer the typed refusal.
   */
  readonly readItems: (input: {
    sessionId: string;
    after?: number;
    before?: number;
    limit?: number;
  }) => Promise<
    | {
        items: readonly unknown[];
        through: number;
        hasMore: boolean;
        before?: number;
        policyRevision: number;
        cursor: string;
      }
    | TrustedSessionReadRefusal
  >;
}

/**
 * Opens the REAL chat composition: admission + SessionService over the same
 * stores, plus the personal-local execution lane (model target, binding
 * authority, run service, session execution port, session loop pump) built
 * LAZILY on first submission over the live owner — the same lifetime rule
 * the desktop composition applies, because the run scope exists only after
 * bootstrap. Call AFTER `openTrustedSessionStores` succeeded (the sessions
 * domain v2 DDL and the agent_runs schema must exist).
 *
 * `connections` carries the enterprise connection owners (links +
 * device-trust credentials) when the host opened the account-connection
 * lane; the registrar built over them is the SAME shared
 * `LocalConnectedModels` the desktop local host composes, and it wraps BOTH
 * the target's dispatch client (`composeClient`) and the resolver's model
 * authority — so a `connected/…` identifier is admitted, bound and
 * dispatched through one enterprise wire, with no second authority. Null
 * (or omitted) keeps the lane personal-local only.
 */
export async function openTrustedChatServices(
  driver: MobileSqliteDriver,
  stores: TrustedSessionStores,
  resolveAccount: () => Promise<TrustedAccountView | null>,
  now: () => number,
  connections: TrustedEnterpriseConnections | null = null
): Promise<TrustedChatServices> {
  const projects = new SqliteProjects(driver);
  await SqliteProjects.open(driver);
  const admission = new SqliteSessionAdmission(
    driver,
    new SqliteAdmissionRunPort(driver),
    projects
  );
  // US06: ONE hub — the publish side is the run service's session-delta
  // callback below; the subscribe side (bridge event lane) reads the same
  // instance. Single process, so the plain hub is exactly the desktop's.
  const previewHub = new SessionPreviewHub();
  // The cross-ABI preview tail: the hub is droppable by contract and serves
  // live subscribers only, but the bridge lane POLLS — so the publish site
  // also appends to this bounded, ordered ring (frames carry their own
  // identity for client-side dedup; a tail loss is repaired by the next
  // committed item, exactly like a dropped hub frame).
  const previewTail: { seq: number; frame: ReturnType<typeof sessionModelDeltaToPreviewFrame> }[] =
    [];
  let previewSeq = 0;
  const PREVIEW_TAIL_MAX = 512;
  /** Ordered preview frames per poll — oldest-first, never a newest-only slice. */
  const PREVIEW_BATCH_MAX = 24;
  const recordPreview = (frame: ReturnType<typeof sessionModelDeltaToPreviewFrame>): void => {
    previewSeq += 1;
    previewTail.push({ seq: previewSeq, frame });
    if (previewTail.length > PREVIEW_TAIL_MAX) {
      previewTail.splice(0, previewTail.length - PREVIEW_TAIL_MAX);
    }
  };
  // The durable lane: the SAME reader the desktop serves, over the same
  // session_events rows this composition's projections append to.
  const eventReader = new SessionEventReader({ store: stores.sessions });

  // LANE ADMISSION (restart reconciliation): the pump's schedule phase
  // (SessionAdvance → reconcileAuthorization) must NEVER run before a live
  // owner session exists — with no owner the execution port honestly reads
  // `missing_service`, and reconcileAuthorization would treat that as a
  // revocation and CANCEL the durable run a restart is supposed to recover.
  // The lane therefore begins (interval + first kick) only once the account
  // resolves live — through this wrapper every chat-lane identity resolution
  // passes — or an explicit `begin()` from a successful bootstrap.
  let beginLane: () => void = () => undefined;
  const resolveAccountLive = async (): Promise<TrustedAccountView | null> => {
    const account = await resolveAccount();
    if (account !== null) beginLane();
    return account;
  };

  // The enterprise federation registrar (phase 5d): the SAME shared
  // `LocalConnectedModels` the desktop local host composes, over the SAME
  // account-connection links and device-trust credentials the
  // `account.connection.*` entries drive. The actor is resolved LIVE on every
  // registrar call — through the same identity authority wrapper the chat
  // lane uses — so a revoked or expired session immediately loses enterprise
  // model authority, exactly like its personal authority. Null on hosts
  // without the connection lane: the composition below then stays
  // personal-local (no degraded enterprise stand-in).
  const connectedModels =
    connections === null
      ? null
      : new LocalConnectedModels({
          links: connections.links,
          credentials: connections.credentials,
          actor: async () => {
            const account = await resolveAccountLive();
            if (account === null) return null;
            const owner = account.ownerUser;
            if (owner === null) return null;
            return {
              tenantId: owner.tenantId,
              userId: owner.userId,
              accountId: account.accountId
            };
          }
        });

  // The run service composes once, on the first submission after bootstrap —
  // the desktop `resolveAgent` lifetime: `null` until an owner user exists,
  // and every port layered over it keeps refusing `missing_service` then.
  // Construction is SINGLE-FLIGHT: concurrent callers join one in-flight
  // initialization (two live services would mean two claim loops over one
  // ledger), a no-owner outcome is not memoized (the next call retries —
  // bootstrap may land between passes), and once `fence()` ran composition
  // is FROZEN at whatever exists: closing can never mint a fresh unfenced
  // service out of a late submission racing the shutdown.
  let agent: AgentRunService | null = null;
  let agentInit: Promise<AgentRunService | null> | null = null;
  let closing = false;
  let fencedAgent: Promise<void> | null = null;
  const resolveAgent = (): Promise<AgentRunService | null> => {
    if (agent !== null || closing) return Promise.resolve(agent);
    if (agentInit === null) {
      agentInit = (async (): Promise<AgentRunService | null> => {
        try {
          const account = await resolveAccountLive();
          const owner = account?.ownerUser ?? null;
          if (owner === null) return null;
          const principal = { tenantId: owner.tenantId, userId: owner.userId };
          const scope = { tenantId: owner.tenantId, workspaceId: 'personal' };
    // The SAME target instance joins the service and the binding authority —
    // a binding can never seal a capability this runtime cannot execute. The
    // enterprise lane wraps BOTH seams exactly like the desktop composition:
    // `composeClient` federates `connected/…` identifiers through the real
    // device-model wire (per-call connection + credential re-resolution,
    // semantic digest verification, remote 401 → durable connection finish),
    // and `modelAuthority` resolves `connected/…` identifiers plus the
    // preferred-enterprise default when no personal default resolves — the
    // SAME registrar instance on both seams, so admission, binding and
    // dispatch agree on one enterprise authority.
    const target = createPersonalLocalModelTarget({
      store: stores.catalog,
      ...(connectedModels !== null
        ? {
            composeClient: (local, governance) => connectedModels.client(local, governance)
          }
        : {}),
      credentials: stores.credentials,
      principal
    });
    const resolver = createPersonalLocalSubmissionResolver({
      catalog: stores.catalog,
      credentials: stores.credentials,
      ...(connectedModels !== null
        ? {
            modelAuthority: connectedModels.authority(
              modelAuthorityOf(
                stores.catalog,
                new TenantScopeModelAccessPolicy(stores.catalog, async (principal) => [principal]),
                stores.credentials
              ),
              stores.catalog
            )
          }
        : {}),
      // Account liveness through the identity authority itself: the live
      // session's REAL owner-user projection (status from the persisted row,
      // never assumed). Any other subject honestly reads null → the
      // authority's own `account_disabled` refusal.
      identity: {
        getUser: async (userId: string) => {
          const live = await resolveAccountLive();
          return live !== null &&
            live.ownerUser !== null &&
            live.ownerUser.userId === userId
            ? { status: live.ownerUser.status }
            : null;
        }
      },
      targets: [target],
      scope
    });
          const service = new AgentRunService({
            store: stores.runs,
            targets: [target],
            resolver,
            // The authority IS the revalidator/instruction provider (its
            // class implements all three) — the same wiring the desktop
            // composition performs through its optional seams, minus the
            // optionality a differently-typed host variable needs.
            revalidator: {
              revalidateForDispatch: (claim) => resolver.revalidateForDispatch(claim)
            },
            instructions: {
              instructionsFor: (binding, context) => resolver.instructionsFor(binding, context),
              referenceFor: (...args) => resolver.referenceFor(...args)
            },
            authority: 'personal-local',
            scope,
            // The native clock owns every ledger decision (leases, deadlines,
            // recovery), exactly as the identity authority's clock does.
            now: () => new Date(now()),
            // US06 live assistant text: the ONE shared frame mapping; the hub
            // is droppable by contract and the committed projection repairs
            // misses.
            onSessionModelDelta: async (frame) => {
              const mapped = sessionModelDeltaToPreviewFrame(frame);
              previewHub.publish(mapped);
              recordPreview(mapped);
            }
          });
          agent = service;
          // Construction raced the closing fence: publish the instance but
          // hand it the shutdown authority immediately, so a fence that ran
          // during construction still owns this service's claims.
          if (closing) void service.quiesce({ abort: true });
          return service;
        } finally {
          agentInit = null;
        }
      })();
    }
    return agentInit;
  };

  // The REAL session execution port, layered lazily over the run service —
  // the desktop lazySessionExecution shape verbatim: pre-bootstrap refusals
  // retry on the NEXT call (never cached), and a created/duplicate run wakes
  // the pump so the durable admit converges immediately.
  let realPort: SessionExecutionPort | null = null;
  const portOf = async (): Promise<SessionExecutionPort | null> => {
    if (realPort !== undefined && realPort !== null) return realPort;
    const service = await resolveAgent();
    if (service === null) return null;
    realPort = createAgentRunSessionExecutionPort({
      runs: service,
      runStore: stores.runs,
      workspaceId: 'personal',
      // Model-only target: no native tool capabilities exist on this host,
      // and the port seals exactly what the targets declare — never more.
      nativeTools: [],
      session: {
        store: stores.sessions,
        admission
      }
    });
    return realPort;
  };
  const execution: SessionExecutionPort = {
    async preflight(input) {
      const port = await portOf();
      return port === null ? { ok: false, reason: 'missing_service' } : port.preflight(input);
    },
    async submitRun(input) {
      const port = await portOf();
      if (port === null) return { outcome: 'refused', reason: 'missing_service' };
      const outcome = await port.submitRun(input);
      if (outcome.outcome === 'created' || outcome.outcome === 'duplicate') {
        pump.kick();
      }
      return outcome;
    },
    async cancelRun(tenantId: string, runId: string) {
      const port = await portOf();
      return port === null ? false : port.cancelRun(tenantId, runId);
    },
    // Optional members of the frozen interface: absent ones would forward as
    // honest refusal/null; the real port implements both.
    async revalidateRun(tenantId: string, runId: string) {
      const port = await portOf();
      return (
        port?.revalidateRun?.(tenantId, runId) ?? {
          ok: false,
          reason: port === null ? 'missing_service' : 'revalidate_unavailable'
        }
      );
    },
    async runStatus(tenantId: string, runId: string) {
      const port = await portOf();
      return port?.runStatus?.(tenantId, runId) ?? null;
    }
  };

  // The service's kick and the port's wake both target the pump; the pump is
  // created after the service (its schedule lane advances the service), so a
  // late-bound kick holder closes the cycle.
  let kickLoop: () => void = () => undefined;
  const service = new SessionService({
    store: stores.sessions,
    admission,
    execution,
    now: () => new Date(now()),
    kick: () => kickLoop()
  });

  // The single-flight loop: SessionAdvance + SessionScheduler claim queued
  // input, submit the run, then recover and dispatch its model-call intents
  // in the SAME pass — over the same SQLite run-ledger facts twin the
  // desktop reads (T11). Goals ride the same sessions store; skill display
  // metadata stays honestly unpinned (no skills owner on this host).
  const pump = createPersonalLocalSessionLoop({
    runs: {
      recover: async (limit?: number) => {
        const service = await resolveAgent();
        return service === null ? 0 : service.recover(limit);
      },
      dispatchReady: async (limit?: number) => {
        const service = await resolveAgent();
        return service === null ? 0 : service.dispatchReady(limit);
      }
    },
    service,
    admission,
    store: stores.sessions,
    goals: stores.sessions,
    runFacts: createSqliteRunFactsPort({
      runs: stores.runs,
      ledger: new SqliteRunLedgerPort(driver)
    })
  });
  kickLoop = () => pump.kick();

  // The close-time lane (documented on TrustedChatServices): the fence runs
  // the run service's process-shutdown authority SYNCHRONOUSLY (closing flag
  // + controller aborts) before anything is disposed — including a service
  // still under SINGLE-FLIGHT construction, which the fence waits for and
  // fences too; quiesce then stops the admission ticks and awaits both the
  // in-flight pass and the background dispatch chains `pump.stop` alone
  // never owns.
  const fence = (): Promise<void> => {
    if (closing) return fencedAgent ?? Promise.resolve();
    closing = true;
    fencedAgent = (async (): Promise<void> => {
      const composed = agent ?? (await agentInit?.catch(() => null) ?? null);
      if (composed) await composed.quiesce({ abort: true });
    })();
    return fencedAgent;
  };
  const quiesce = async (): Promise<void> => {
    const fenced = fence();
    await pump.stop();
    await fenced;
  };
  // LANE ADMISSION (see resolveAccountLive): the interval and the first kick
  // arm ONLY once a live owner exists — never at open, or a restart's first
  // schedule pass would run before the account session is re-established and
  // revoke the very runs it exists to recover. Once begun, interval passes
  // keep recovery converging (the desktop starts and kicks its loop the same
  // way); every pass is single-flight, so ticks can never stack. The interval
  // needs the realm timer facility — on a host without it (an ABI 1.0 shell
  // that injects no timers) convergence stays kick-driven only: submissions
  // still settle durably through the same single pass, honestly without
  // background ticks.
  let laneBegun = false;
  const begin = (): void => {
    if (laneBegun) return;
    laneBegun = true;
    if (typeof (globalThis as { setInterval?: unknown }).setInterval === 'function') {
      pump.start();
    }
    pump.kick();
  };
  beginLane = begin;

  // The poll the bridge lane drives: durable page + preview tail in ONE
  // settlement. Ownership is checked against the session row with the SAME
  // verdict split the desktop readRole answers: missing/tombstoned → 404,
  // foreign owner → 403 — typed verdicts the transport maps to the honest
  // status/code, never a generic trusted_entry_failed 503.
  const pollEvents = async (input: {
    sessionId: string;
    cursor?: string;
    previewSeq?: number;
    limit?: number;
    from?: 'head';
  }) => {
    const owned = await readOwnedSession(input.sessionId);
    if (!owned.ok) return owned.refusal;
    const owner = { tenantId: owned.scope.tenantId };
    const access = { audience: 'owner' as const, historyFromInputSeq: 0 };
    // Stream-lane start (`from: 'head'`): the cursor the desktop stream route
    // mints at the durable head — a reader that loads its item snapshot after
    // subscribing must not replay the whole log first.
    const cursor =
      input.from === 'head' && input.cursor === undefined
        ? await eventReader.cursorAt(
            { tenantId: owner.tenantId },
            input.sessionId,
            access,
            await stores.sessions.eventHead({ tenantId: owner.tenantId }, input.sessionId)
          )
        : input.cursor;
    const page = await eventReader.page({ tenantId: owner.tenantId }, input.sessionId, access, {
      ...(cursor !== undefined ? { cursor } : {}),
      limit: Math.min(Math.max(input.limit ?? 50, 1), 100)
    });
    const after = input.previewSeq ?? 0;
    const mine = previewTail.filter(
      (entry) => entry.seq > after && entry.frame.sessionId === input.sessionId
    );
    // Ordered bounded delivery from the cursor: the OLDEST pending frames go
    // first and `nextPreviewSeq` advances only past frames actually DELIVERED
    // — frames carry incremental deltas, so a newest-only slice would skip
    // early text with no way back. `previewPending` tells the client another
    // immediate poll drains more; `previewsTruncated` reports ring overflow
    // PAST the cursor (evicted before delivery): the client resyncs from the
    // committed projection instead of silently rendering a hole.
    const batch = mine.slice(0, PREVIEW_BATCH_MAX);
    const previews = batch.map((entry) => ({ seq: entry.seq, frame: entry.frame }));
    const previewsTruncated =
      previewTail.length > 0 &&
      previewTail[0]!.seq > after + 1 &&
      mine.length > 0 &&
      mine[0]!.seq > after + 1;
    return {
      events: page.events,
      cursor: page.cursor,
      resyncRequired: page.resyncRequired,
      policyRevision: page.policyRevision,
      previews,
      nextPreviewSeq: previews.length > 0 ? previews[previews.length - 1]!.seq : after,
      previewPending: mine.length > batch.length,
      previewsTruncated
    };
  };

  // The item projection the items lane advances — the SAME class the desktop
  // items route advances before every read (created once; advance is
  // idempotent reconciliation over the durable log).
  const itemProjection = new SessionItemProjection({ store: stores.sessions });

  // Ownership with the desktop readRole verdict split: missing/tombstoned →
  // 404 session_not_found, foreign owner → 403 permission_denied, no live
  // owner → 403 (nothing is readable for this account; the entries normally
  // refuse earlier through requireActor). Every owner read below shares this
  // one honest verdict.
  const readOwnedSession = async (
    sessionId: string
  ): Promise<
    | { ok: true; scope: { tenantId: string }; record: TrustedSessionRecord; userId: string }
    | { ok: false; refusal: TrustedSessionReadRefusal }
  > => {
    const account = await resolveAccountLive();
    const owner = account?.ownerUser ?? null;
    if (owner === null) return { ok: false, refusal: sessionForbidden() };
    const scope = { tenantId: owner.tenantId };
    const record = await stores.sessions.getSession(scope, sessionId);
    if (record === null || record.lifecycle === 'tombstoned') {
      return { ok: false, refusal: sessionNotFound() };
    }
    if (record.ownerId !== owner.userId) {
      return { ok: false, refusal: sessionForbidden() };
    }
    return { ok: true, scope, record, userId: owner.userId };
  };

  // The authoritative detail page the shared SessionPage loads first: the
  // SAME inputs/liveRun/eventHead the desktop GET /sessions/:id serves. Fork
  // origin, external-agent source/history, personal companion and project
  // association are honestly ABSENT — this composition owns no such
  // authorities, and the shared view types them all optional.
  const readDetail = async (input: {
    sessionId: string;
    afterInputSeq?: number;
    limit?: number;
    pendingOnly?: boolean;
  }) => {
    const owned = await readOwnedSession(input.sessionId);
    if (!owned.ok) return owned.refusal;
    const { scope, record } = owned;
    const limit = Math.min(Math.max(input.limit ?? 100, 1), 1000);
    const inputs = await admission.listInputs(scope, input.sessionId, {
      pendingOnly: input.pendingOnly === true,
      afterSeq: Math.max(input.afterInputSeq ?? 0, 0),
      limit
    });
    // lastTaskMode reads the LAST input's authority ceiling — the same
    // desktop derivation (the mode the next send continues from).
    const lastAuthorityInput = (
      await admission.listInputs(scope, input.sessionId, {
        afterSeq: record.nextInputSeq - 2,
        limit: 1
      })
    )[0];
    const taskModeOf = (ceiling: unknown) =>
      (ceiling as { executionOptions?: { taskMode?: string } } | null | undefined)?.executionOptions
        ?.taskMode;
    const liveRun = await admission.liveRootRun(scope, input.sessionId);
    return {
      session: {
        id: record.id,
        lastTaskMode: taskModeOf(lastAuthorityInput?.authorityCeiling),
        projectId: null,
        title: record.title,
        lifecycle: record.lifecycle,
        revision: record.revision,
        controlRevision: record.controlRevision,
        policyRevision: record.policyRevision,
        stopEpoch: record.stopEpoch,
        dispatchPaused: record.dispatchPaused ?? false,
        mainRunId: record.mainRunId,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString()
      },
      role: 'owner',
      liveRun,
      hasMoreInputs: inputs.length === limit,
      inputs: inputs.map((row) => ({
        taskMode: taskModeOf(row.authorityCeiling),
        id: row.id,
        inputSeq: row.inputSeq,
        kind: row.kind,
        text:
          typeof row.content === 'string'
            ? row.content
            : (row.content as { text?: string } | null)?.text,
        attachmentVersionIds: row.attachmentVersionIds,
        status: row.status,
        targetRunId: row.targetRunId,
        claim: row.claim,
        questionContinuation: answerContinuationOf(
          {
            type: row.actorType,
            id: row.actorId,
            authorityCeiling: row.authorityCeiling
          },
          row.content
        ),
        blockedReason: row.blockedReason,
        createdAt: row.createdAt.toISOString()
      })),
      eventHead: await stores.sessions.eventHead(scope, input.sessionId)
    };
  };

  const readItems = async (input: {
    sessionId: string;
    after?: number;
    before?: number;
    limit?: number;
  }) => {
    const owned = await readOwnedSession(input.sessionId);
    if (!owned.ok) return owned.refusal;
    const { scope, record } = owned;
    const access = { audience: 'owner' as const, historyFromInputSeq: 0 };
    // Items must never trail the log the client just paged through: advance
    // the rebuildable projection BEFORE reading (the desktop items route's
    // invariant, over the same projection class and store).
    const projected = await itemProjection.advance(scope, input.sessionId);
    const page = await eventReader.items(scope, input.sessionId, access, stores.sessions, {
      ...(input.after !== undefined ? { afterSeq: input.after } : {}),
      ...(input.before !== undefined ? { beforeSeq: input.before } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {})
    });
    return {
      items: page.items,
      through:
        input.before !== undefined ? Math.max(page.through, projected.throughSeq) : page.through,
      hasMore: page.hasMore,
      ...(page.before !== undefined ? { before: page.before } : {}),
      policyRevision: record.policyRevision,
      cursor: await eventReader.cursorAt(scope, input.sessionId, access, projected.throughSeq)
    };
  };

  return {
    admission,
    service,
    previewHub,
    pump,
    stores,
    connectedModels,
    fence,
    quiesce,
    begin,
    pollEvents,
    readDetail,
    readItems
  };
}

// -- view sanitation ---------------------------------------------------------

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function failInvalid(detail: string): never {
  throw new TrustedEntryFailure('trusted_payload_invalid', detail);
}

const TOKEN_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/u;
const SESSION_ID_PATTERN = /^[0-9a-f][0-9a-f-]{7,63}$/u;
const TEXT_MAX = 100_000;

/** null and absent mean the same thing for every optional field (3-layer rule). */
function optionalString(payload: Record<string, unknown>, key: string): string | undefined {
  const value = payload[key];
  if (value === null || value === undefined) return undefined;
  if (typeof value !== 'string') failInvalid(`${key} must be a string when present`);
  return value;
}

function requireToken(payload: Record<string, unknown>, key: string): string {
  const value = optionalString(payload, key);
  if (value === undefined || !TOKEN_PATTERN.test(value)) {
    failInvalid(`${key} is required and must be a bounded token string`);
  }
  return value;
}

function optionalSessionId(payload: Record<string, unknown>): string | undefined {
  const value = optionalString(payload, 'sessionId');
  if (value === undefined) return undefined;
  if (!SESSION_ID_PATTERN.test(value)) failInvalid('sessionId must be an entity id');
  return value;
}

// -- the entries -------------------------------------------------------------

/**
 * Builds the chat admission entries. `services` is a GETTER (the engine may
 * suspend/close between calls); `resolveAccount` revalidates the live
 * session on EVERY call — the actor is always derived from the identity
 * authority, never from the payload.
 */
export function buildTrustedChatEntries(
  services: () => TrustedChatServices,
  resolveAccount: () => Promise<TrustedAccountView | null>,
  workspaceId: string
): Map<string, TrustedEntryHandler> {
  const requireActor = async (): Promise<{
    tenantId: string;
    userId: string;
    actor: SessionActorRef;
  }> => {
    const account = await resolveAccount();
    if (account === null) {
      throw new TrustedEntryFailure(
        'trusted_entry_failed',
        'no live local account session; bootstrap first'
      );
    }
    if (account.ownerUser === null) {
      throw new TrustedEntryFailure(
        'trusted_entry_failed',
        'the local account has no owner user projection; the conversation slice requires one'
      );
    }
    return {
      tenantId: account.ownerUser.tenantId,
      userId: account.ownerUser.userId,
      actor: { type: 'human', id: account.ownerUser.userId }
    };
  };

  const sessionDraftCreate: TrustedEntryHandler = async (payload) => {
    if (payload !== null && payload !== undefined) {
      failInvalid('session.draft.create takes no payload');
    }
    const { tenantId, actor } = await requireActor();
    const draft = await services().service.createDraft(tenantId, actor);
    return {
      draftId: draft.draftId,
      submissionToken: draft.submissionToken,
      expiresAt: draft.expiresAt
    };
  };

  const sessionInputSubmit: TrustedEntryHandler = async (raw) => {
    if (!isObject(raw)) failInvalid('session.input.submit requires an object payload');
    // The ONE canonical parser (the SAME zod contract the desktop API route
    // validates against): every supported field is admitted, every
    // cross-field rule (steer targets, content presence, debug isolation,
    // external-agent exclusivity, unique skills/agents) is enforced HERE at
    // the boundary, and NOTHING is stripped or defaulted. `kind` is REQUIRED
    // (the shared composer always sends it; there is no pre-v1.5 submit wire
    // to default for), and text is uncapped by policy — the 256 KiB
    // whole-envelope budget is the honest wire bound.
    const parsed = sessionSubmissionRequestSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = issue?.path?.length ? ` at ${issue.path.join('.')}` : '';
      failInvalid(
        `session.input.submit failed the canonical submission contract${where}: ${issue?.message ?? 'unknown'}`
      );
    }
    const submission = parsed.data;
    // The SAME admission normalization the desktop route performs after its
    // canonical parse (apps/api/src/sessions.ts): interactions are answered
    // through their own owner (a block cannot claim a response credential),
    // text is derived from whichever content shape carried it, and the run
    // body seals ONE content object + merged attachment ids — one canonical
    // semantic path, not a mobile variant.
    const blocks = Array.isArray(submission.content) ? submission.content : [];
    if (blocks.some((block) => block.type === 'interaction_response')) {
      failInvalid('interaction responses are submitted through their own interaction owner');
    }
    const blockText = blocks
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n');
    const contentObject = Array.isArray(submission.content) ? undefined : submission.content;
    const text =
      submission.text ?? (Array.isArray(submission.content) ? blockText : contentObject?.text) ??
      '';
    if (!text.trim() && !(submission.kind === 'steer' && (contentObject?.annotations?.length ?? 0) > 0)) {
      failInvalid('session.input.submit input content is empty');
    }
    const normalized = {
      ...submission,
      text,
      content: {
        text,
        ...(contentObject?.annotations?.length ? { annotations: contentObject.annotations } : {})
      },
      attachmentVersionIds: [
        ...new Set([
          ...submission.attachmentVersionIds,
          ...blocks.filter((block) => block.type === 'attachment').map((block) => block.versionId)
        ])
      ]
    };
    const { tenantId, actor } = await requireActor();
    // The full canonical body forwards VERBATIM: plugins/connectors/skills/
    // resources/documents/external agents are refused by the REAL preflight
    // authority (null plugin/skill/service authorities compose the honest
    // typed verdicts) — never silently dropped here. The service's own typed
    // verdict crosses unsoftened.
    const result: ServiceSubmitResult = await services().service.submit(
      { tenantId, workspaceId },
      actor,
      normalized
    );
    if (!result.ok) {
      // The service's OWN typed verdict, verbatim — the entry invents no
      // policy and never softens a refusal into success.
      return { ok: false, code: result.code, status: result.status, message: result.message };
    }
    return {
      ok: true,
      sessionId: result.sessionId,
      inputId: result.inputId,
      inputSeq: result.inputSeq,
      disposition: result.disposition,
      cursor: result.cursor,
      replayed: result.replayed
    };
  };

  const sessionSubmissionStatus: TrustedEntryHandler = async (raw) => {
    if (!isObject(raw)) failInvalid('session.submission.status requires { token }');
    for (const key of Object.keys(raw)) {
      if (key !== 'token') failInvalid('session.submission.status accepts only a token field');
    }
    const token = requireToken(raw, 'token');
    const { tenantId, userId } = await requireActor();
    return services().service.submissionStatus(tenantId, userId, token);
  };

  const sessionControl: TrustedEntryHandler = async (raw) => {
    if (!isObject(raw)) failInvalid('session.control requires an object payload');
    const allowed = [
      'sessionId',
      'controlToken',
      'action',
      'expectedControlRevision',
      'inputId',
      'text',
      'scope'
    ];
    for (const key of Object.keys(raw)) {
      if (!allowed.includes(key)) {
        failInvalid(
          'session.control accepts only sessionId/controlToken/action/expectedControlRevision/inputId/text/scope'
        );
      }
    }
    const sessionId = optionalSessionId(raw);
    if (sessionId === undefined) failInvalid('session.control requires sessionId');
    const controlToken = requireToken(raw, 'controlToken');
    const action = optionalString(raw, 'action');
    if (
      action === undefined ||
      !['stop', 'continue', 'cancel_queued', 'edit_queued'].includes(action)
    ) {
      failInvalid('session.control action must be stop, continue, cancel_queued or edit_queued');
    }
    const expectedControlRevision = raw['expectedControlRevision'];
    if (
      expectedControlRevision !== undefined &&
      expectedControlRevision !== null &&
      (!Number.isSafeInteger(expectedControlRevision) || (expectedControlRevision as number) < 0)
    ) {
      failInvalid('session.control expectedControlRevision must be a non-negative integer');
    }
    const inputId = optionalString(raw, 'inputId');
    if (inputId !== undefined && !TOKEN_PATTERN.test(inputId)) {
      failInvalid('session.control inputId must be a bounded id string');
    }
    const text = optionalString(raw, 'text');
    if (text !== undefined && (text.trim().length === 0 || text.length > TEXT_MAX)) {
      failInvalid('session.control text must be 1..100000 characters when present');
    }
    const scope = optionalString(raw, 'scope');
    if (scope !== undefined && scope !== 'session' && scope !== 'run') {
      failInvalid('session.control scope must be session or run');
    }
    if (['cancel_queued', 'edit_queued'].includes(action!) && inputId === undefined) {
      failInvalid('session.control requires inputId for cancel_queued/edit_queued');
    }
    if (action === 'edit_queued' && text === undefined) {
      failInvalid('session.control requires text for edit_queued');
    }
    const { tenantId, actor } = await requireActor();
    const result = await services().service.control({ tenantId }, actor, sessionId, {
      controlToken,
      action: action as 'stop' | 'continue' | 'cancel_queued' | 'edit_queued',
      ...(expectedControlRevision !== undefined && expectedControlRevision !== null
        ? { expectedControlRevision: expectedControlRevision as number }
        : {}),
      ...(inputId ? { inputId } : {}),
      ...(text ? { text } : {}),
      ...(scope ? { scope: scope as 'session' | 'run' } : {})
    });
    if (!result.ok) {
      return { ok: false, code: result.code, status: result.status, message: result.message };
    }
    return {
      ok: true,
      outcome: result.outcome,
      runId: result.runId,
      controlRevision: result.controlRevision,
      stopEpoch: result.stopEpoch
    };
  };

  const sessionEventsPoll: TrustedEntryHandler = async (raw) => {
    if (!isObject(raw)) failInvalid('session.events.poll requires an object payload');
    const allowed = ['sessionId', 'cursor', 'previewSeq', 'limit', 'from'];
    for (const key of Object.keys(raw)) {
      if (!allowed.includes(key)) {
        failInvalid('session.events.poll accepts only sessionId/cursor/previewSeq/limit/from');
      }
    }
    const sessionId = optionalSessionId(raw);
    if (sessionId === undefined) failInvalid('session.events.poll requires sessionId');
    const from = optionalString(raw, 'from');
    if (from !== undefined && from !== 'head') {
      failInvalid('session.events.poll from must be head when present');
    }
    const cursor = optionalString(raw, 'cursor');
    if (cursor !== undefined && (cursor.length === 0 || cursor.length > 512)) {
      failInvalid('session.events.poll cursor must be a bounded non-empty string');
    }
    const previewSeq = raw['previewSeq'];
    if (
      previewSeq !== undefined &&
      previewSeq !== null &&
      (!Number.isSafeInteger(previewSeq) || (previewSeq as number) < 0)
    ) {
      failInvalid('session.events.poll previewSeq must be a non-negative integer');
    }
    const rawLimit = raw['limit'];
    if (
      rawLimit !== undefined &&
      rawLimit !== null &&
      (!Number.isSafeInteger(rawLimit) || (rawLimit as number) < 1 || (rawLimit as number) > 100)
    ) {
      failInvalid('session.events.poll limit must be an integer between 1 and 100');
    }
    await requireActor();
    const outcome = await services().pollEvents({
      sessionId,
      ...(cursor !== undefined ? { cursor } : {}),
      ...(from !== undefined ? { from } : {}),
      ...(previewSeq !== undefined && previewSeq !== null
        ? { previewSeq: previewSeq as number }
        : {}),
      ...(rawLimit !== undefined && rawLimit !== null ? { limit: rawLimit as number } : {})
    });
    // Missing/foreign session: the domain's OWN typed verdict (404/403) crosses
    // as the entry's result — the transport maps the honest status/code, never
    // a generic trusted_entry_failed the shared reader could only retry.
    if (isSessionReadRefusal(outcome)) return outcome;
    return outcome;
  };

  const sessionDetail: TrustedEntryHandler = async (raw) => {
    if (!isObject(raw)) failInvalid('session.detail requires { sessionId }');
    for (const key of Object.keys(raw)) {
      if (key !== 'sessionId' && key !== 'afterInputSeq' && key !== 'limit' && key !== 'pendingOnly') {
        failInvalid('session.detail accepts only sessionId/afterInputSeq/limit/pendingOnly');
      }
    }
    const sessionId = optionalSessionId(raw);
    if (sessionId === undefined) failInvalid('session.detail requires sessionId');
    const optionalCount = (key: string): number | undefined => {
      const value = raw[key];
      if (value === undefined || value === null) return undefined;
      if (!Number.isSafeInteger(value) || (value as number) < 0) {
        failInvalid(`session.detail ${key} must be a non-negative integer when present`);
      }
      return value as number;
    };
    const afterInputSeq = optionalCount('afterInputSeq');
    const limit = optionalCount('limit');
    if (limit !== undefined && (limit < 1 || limit > 1000)) {
      failInvalid('session.detail limit must be an integer between 1 and 1000');
    }
    const pendingOnly = raw['pendingOnly'];
    if (pendingOnly !== undefined && pendingOnly !== null && typeof pendingOnly !== 'boolean') {
      failInvalid('session.detail pendingOnly must be a boolean when present');
    }
    await requireActor();
    const detail = await services().readDetail({
      sessionId,
      ...(afterInputSeq !== undefined ? { afterInputSeq } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(pendingOnly !== undefined && pendingOnly !== null
        ? { pendingOnly: pendingOnly as boolean }
        : {})
    });
    if (isSessionReadRefusal(detail)) return detail;
    return detail;
  };

  const sessionItems: TrustedEntryHandler = async (raw) => {
    if (!isObject(raw)) failInvalid('session.items requires { sessionId }');
    for (const key of Object.keys(raw)) {
      if (key !== 'sessionId' && key !== 'after' && key !== 'before' && key !== 'limit') {
        failInvalid('session.items accepts only sessionId/after/before/limit');
      }
    }
    const sessionId = optionalSessionId(raw);
    if (sessionId === undefined) failInvalid('session.items requires sessionId');
    const optionalCount = (key: string): number | undefined => {
      const value = raw[key];
      if (value === undefined || value === null) return undefined;
      if (!Number.isSafeInteger(value) || (value as number) < 0) {
        failInvalid(`session.items ${key} must be a non-negative integer when present`);
      }
      return value as number;
    };
    const after = optionalCount('after');
    const before = optionalCount('before');
    const limit = optionalCount('limit');
    if (limit !== undefined && (limit < 1 || limit > 1000)) {
      failInvalid('session.items limit must be an integer between 1 and 1000');
    }
    await requireActor();
    const page = await services().readItems({
      sessionId,
      ...(after !== undefined ? { after } : {}),
      ...(before !== undefined ? { before } : {}),
      ...(limit !== undefined ? { limit } : {})
    });
    if (isSessionReadRefusal(page)) return page;
    return page;
  };

  return new Map<string, TrustedEntryHandler>([
    ['session.draft.create', sessionDraftCreate],
    ['session.input.submit', sessionInputSubmit],
    ['session.submission.status', sessionSubmissionStatus],
    ['session.control', sessionControl],
    ['session.events.poll', sessionEventsPoll],
    ['session.detail', sessionDetail],
    ['session.items', sessionItems]
  ]);
}

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { MonitorService } from '@keeco/monitor';
import type { CollaborationPublic } from '@keeco/contracts';
import {
  askInputSchema,
  collaborationCreateSchema,
  collaborationEventsPageSchema,
  messagePostSchema,
  outerCommandSchema,
  outerRunSubmitSchema,
  participantAddSchema,
  submitInputSchema
} from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';
import { parseSkillUpgradeDecision } from '@keeco/skills';
import {
  CollaborationCompat,
  legacyRoleAllowed,
  type LegacyCollaborationAction,
  type LegacyCollaborationEnvelope,
  type LegacyCollaborationHandle
} from './collaboration-compat.js';

export interface CollaborationRoutesOptions {
  /**
   * US11 slice (a): the session-backed translation layer, resolved PER CALL
   * (the collaboration mount precedes the session block that composes it —
   * the channel-bridge idiom). Every handle the legacy surface still speaks
   * resolves through HERE — no CollaborationService instantiation, no
   * outer-run authority, never a new collaborations row. Null on the
   * no-database profile: reads that need the surface degrade honestly
   * (bounded 503, never a fake translation), exactly like the channel entry.
   */
  compat: () => CollaborationCompat | null;
  monitor: MonitorService;
  /**
   * Non-blocking execution kick (R09): mutating handlers call it after the
   * durable accept; the app's single-flight pump runs session convergence plus
   * the scheduler lane off the request path.
   */
  kickExecution: () => void;
  /** Concurrent event-stream connections; excess gets 503 STREAM_LIMIT. */
  maxStreams?: number;
  workspaceId?: string;
  /** Tenant used on the trusted-local profile (no session principal). */
  defaultTenantId?: string;
  revalidateSession?: (request: FastifyRequest) => Promise<boolean>;
  decideSkillUpgrade?: (input: {
    tenantId: string;
    userId: string;
    collaborationId: string;
    content: string;
  }) => Promise<void>;
}

/** The v1 public envelope (collaborationPublicSchema has no version field). */
function toCollaboration(envelope: LegacyCollaborationEnvelope): CollaborationPublic {
  return {
    collaborationId: envelope.collaborationId,
    tenantId: envelope.tenantId,
    workspaceId: envelope.workspaceId,
    kind: envelope.kind,
    purpose: envelope.purpose,
    title: envelope.title,
    sessionId: envelope.sessionId,
    createdAt: envelope.createdAt,
    updatedAt: envelope.updatedAt
  };
}

/**
 * Collaboration API, US11 slice (a) shape: the retired outer aggregate's REST
 * face, translated onto the unified Session surface. Handlers resolve every
 * handle through the compat layer, gate reads/writes on the translated
 * membership roster (the ONE roster authority), and kick the single-flight
 * pump after mutating requests (never awaiting it, R09). Historical rows
 * without a session binding serve read-only and REFUSE writes with the honest
 * retirement notice — the aggregate is retired, not kept alive.
 */
export function registerCollaborationRoutes(
  app: FastifyInstance,
  options: CollaborationRoutesOptions
): void {
  const { monitor, kickExecution } = options;
  ensureStreamRegistry(app);
  const workspaceOf = () => options.workspaceId ?? 'default';
  const tenantOf = (request: FastifyRequest) =>
    request.sessionPrincipal?.user.tenantId ?? options.defaultTenantId ?? 'default';

  /** The translation surface, or the honest bounded refusal (no database). */
  const requireCompat = (reply: FastifyReply): CollaborationCompat | null => {
    if (!reply.request.sessionPrincipal) {
      void reply.code(401).send({
        error: {
          code: 'AUTHENTICATION_REQUIRED',
          message: '需要登录。',
          requestId: reply.request.id
        }
      });
      return null;
    }
    const compat = options.compat();
    if (!compat) {
      void reply.code(503).send({
        error: {
          code: 'COLLABORATION_SURFACE_UNAVAILABLE',
          message: '未配置数据库：协作兼容层需要统一会话存储。',
          requestId: reply.request.id
        }
      });
    }
    return compat;
  };

  const invalid = (reply: FastifyReply, code: string, message: string) =>
    reply.code(400).send({ error: { code, message, requestId: reply.request.id } });

  const notFound = (reply: FastifyReply, code: string) =>
    reply.code(404).send({
      error: { code, message: 'Resource not found', requestId: reply.request.id }
    });

  const actorMismatch = (reply: FastifyReply, claimed: string, actual: string) =>
    reply.code(403).send({
      error: {
        code: 'ACTOR_MISMATCH',
        message: `Claimed actor ${claimed} does not match session user ${actual}`,
        requestId: reply.request.id
      }
    });

  /**
   * The retirement refusal (slice-(a) decision): historical unbound handles
   * never gain new writes. 410 Gone with the retirement notice, so clients can
   * distinguish "retired" from "not found" and from authorization failures.
   */
  const retired = (reply: FastifyReply) =>
    reply.code(410).send({
      error: {
        code: 'COLLABORATION_RETIRED',
        message:
          '该协作已归档为历史数据：协作聚合已退役，写入请使用统一会话接口（/api/v1/sessions）。',
        requestId: reply.request.id
      }
    });

  /** Resolve-or-404 through the ONE handle authority. */
  const resolveOr404 = async (
    compat: CollaborationCompat,
    request: FastifyRequest,
    reply: FastifyReply,
    collaborationId: string
  ): Promise<LegacyCollaborationHandle | null> => {
    const resolved = await compat.resolve(tenantOf(request), collaborationId);
    if (!resolved) {
      await notFound(reply, 'COLLABORATION_NOT_FOUND');
      return null;
    }
    return resolved;
  };

  /**
   * Read gate (S2 semantics preserved): with a verified session the reader
   * must hold an active membership on the handle's live roster surface
   * (session memberships for translated handles, legacy rows for readonly).
   * Requests without a verified Session principal fail closed.
   */
  const canRead = async (
    compat: CollaborationCompat,
    request: FastifyRequest,
    resolved: LegacyCollaborationHandle
  ): Promise<boolean> => {
    const principal = request.sessionPrincipal;
    if (!principal) return false;
    const member = await compat.membershipOf(resolved, 'human', principal.user.id);
    return member?.status === 'active' && compat.envelope(resolved).workspaceId === workspaceOf();
  };

  /** Role gate (S2): membership + the legacy action table over the mapped role. */
  const requireAction = async (
    compat: CollaborationCompat,
    request: FastifyRequest,
    reply: FastifyReply,
    resolved: LegacyCollaborationHandle,
    action: LegacyCollaborationAction
  ): Promise<boolean> => {
    const principal = request.sessionPrincipal;
    if (!principal) return false;
    const member = await compat.membershipOf(resolved, 'human', principal.user.id);
    if (!member || !(await canRead(compat, request, resolved))) {
      await reply.code(403).send({
        error: {
          code: 'NOT_PARTICIPANT',
          message: 'Not a participant of this collaboration',
          requestId: request.id
        }
      });
      return false;
    }
    if (!legacyRoleAllowed(member.role, action)) {
      await reply.code(403).send({
        error: {
          code: 'ROLE_FORBIDDEN',
          message: `Role ${member.role} may not perform ${action}`,
          requestId: request.id
        }
      });
      return false;
    }
    return true;
  };

  /** Kick the execution pump; convergence happens off the request path. */
  const drive = (): void => kickExecution();

  // ---- Collaboration envelope ---------------------------------------------------------

  app.post('/api/v1/collaborations', async (request, reply) => {
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const parsed = collaborationCreateSchema.safeParse(request.body);
    if (!parsed.success)
      return invalid(
        reply,
        'INVALID_COLLABORATION',
        'Collaboration create failed schema validation'
      );
    const principal = request.sessionPrincipal;
    if (principal && parsed.data.ownerId !== principal.user.id)
      return actorMismatch(reply, parsed.data.ownerId, principal.user.id);
    // Slice-(a) decision: create mints ONE unified Session under a fresh
    // opaque handle (kind='collaboration' alias). kind/purpose in the request
    // stay accepted but neutral — Session carries no outer-coordination facts.
    const minted = await compat.mint({
      tenantId: tenantOf(request),
      workspaceId: workspaceOf(),
      ownerId: parsed.data.ownerId,
      title: parsed.data.title
    });
    monitor.record({
      layer: 'L1',
      level: 'info',
      component: 'api',
      name: 'collaboration.compat.minted',
      message: `Legacy collaboration create translated to session ${minted.sessionId}`
    });
    return reply.code(201).send({ collaboration: toCollaboration(minted.envelope) });
  });

  app.get('/api/v1/collaborations', async (request, reply) => {
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const query = request.query as Record<string, string | undefined>;
    const limit = Math.min(Math.max(Number(query['limit'] ?? 20) || 20, 1), 100);
    const afterCreatedAt =
      query['afterCreatedAt'] && !Number.isNaN(Date.parse(query['afterCreatedAt']))
        ? new Date(query['afterCreatedAt'])
        : undefined;
    const afterId = query['afterId'];
    const entries = await compat.list(tenantOf(request), {
      limit,
      workspaceId: workspaceOf(),
      ...(request.sessionPrincipal ? { memberId: request.sessionPrincipal.user.id } : {}),
      ...(afterCreatedAt ? { afterUpdatedAt: afterCreatedAt, ...(afterId ? { afterId } : {}) } : {})
    });
    return { collaborations: entries.map((entry) => toCollaboration(entry.envelope)) };
  });

  app.get('/api/v1/collaborations/:collaborationId', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const resolved = await resolveOr404(compat, request, reply, collaborationId);
    if (!resolved) return reply;
    if (!(await canRead(compat, request, resolved)))
      return notFound(reply, 'COLLABORATION_NOT_FOUND');
    return { collaboration: toCollaboration(compat.envelope(resolved)) };
  });

  // US08/US10 transitional binding face. New handles are BORN bound (the mint
  // is the binding), so translated handles answer already-bound; historical
  // rows no longer accept bindings — the 0166 gate is closed by retirement.
  app.post('/api/v1/collaborations/:collaborationId/session-binding', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
    const principal = request.sessionPrincipal;
    if (!principal) {
      return reply.code(401).send({
        error: { code: 'AUTHENTICATION_REQUIRED', message: '需要登录后绑定会话。' }
      });
    }
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const body = request.body as { sessionId?: unknown };
    if (typeof body.sessionId !== 'string' || body.sessionId === '') {
      return invalid(reply, 'INVALID_SESSION_BINDING', 'sessionId is required');
    }
    const resolved = await resolveOr404(compat, request, reply, collaborationId);
    if (!resolved) return reply;
    if (!(await canRead(compat, request, resolved)))
      return notFound(reply, 'COLLABORATION_NOT_FOUND');
    if (resolved.disposition === 'readonly') return retired(reply);
    if (resolved.sessionId !== body.sessionId) {
      // Binding migration across sessions was never legal (0166 one-way gate)
      // and stays illegal here: the handle's session is fixed at translation.
      return reply.code(409).send({
        error: {
          code: 'SESSION_BOUND_ELSEWHERE',
          message: '该句柄已绑定其他会话，绑定不可迁移。',
          requestId: request.id
        }
      });
    }
    return reply.send({
      collaboration: toCollaboration(compat.envelope(resolved)),
      outcome: 'bound'
    });
  });

  // ---- Participants --------------------------------------------------------------------

  app.get('/api/v1/collaborations/:collaborationId/participants', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const resolved = await resolveOr404(compat, request, reply, collaborationId);
    if (!resolved) return reply;
    if (!(await canRead(compat, request, resolved)))
      return notFound(reply, 'COLLABORATION_NOT_FOUND');
    return { participants: await compat.participants(resolved) };
  });

  app.post('/api/v1/collaborations/:collaborationId/participants', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const parsed = participantAddSchema.safeParse(request.body);
    if (!parsed.success)
      return invalid(reply, 'INVALID_PARTICIPANT', 'Participant add failed schema validation');
    const principal = request.sessionPrincipal;
    if (
      principal &&
      (parsed.data.actorType !== 'human' || parsed.data.actorId !== principal.user.id)
    )
      return actorMismatch(
        reply,
        `${parsed.data.actorType}:${parsed.data.actorId}`,
        `human:${principal.user.id}`
      );
    const resolved = await resolveOr404(compat, request, reply, collaborationId);
    if (!resolved) return reply;
    if (!(await requireAction(compat, request, reply, resolved, 'participant.add'))) return reply;
    const added = await compat.addParticipant(resolved, {
      actorId: request.sessionPrincipal?.user.id,
      principalType: parsed.data.principalType,
      principalId: parsed.data.principalId,
      role: parsed.data.role
    });
    if (added.outcome === 'retired') return retired(reply);
    if (added.outcome === 'refused') {
      return reply.code(403).send({
        error: {
          code: 'PARTICIPANT_REJECTED',
          message: `Participant add rejected: ${added.code}`,
          requestId: request.id
        }
      });
    }
    const participants = await compat.participants(resolved);
    const participant = participants.find(
      (candidate) =>
        candidate.principalType === parsed.data.principalType &&
        candidate.principalId === parsed.data.principalId
    );
    return reply.code(added.outcome === 'added' ? 201 : 200).send({
      outcome: added.outcome,
      ...(participant ? { participant } : {})
    });
  });

  // ---- Messages ------------------------------------------------------------------------

  app.post('/api/v1/collaborations/:collaborationId/messages', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const parsed = messagePostSchema.safeParse(request.body);
    if (!parsed.success)
      return invalid(reply, 'INVALID_MESSAGE', 'Message failed schema validation');
    const principal = request.sessionPrincipal;
    if (
      principal &&
      (parsed.data.authorType !== 'human' || parsed.data.authorId !== principal.user.id)
    )
      return actorMismatch(
        reply,
        `${parsed.data.authorType}:${parsed.data.authorId}`,
        `human:${principal.user.id}`
      );
    const resolved = await resolveOr404(compat, request, reply, collaborationId);
    if (!resolved) return reply;
    if (!(await requireAction(compat, request, reply, resolved, 'message.post'))) return reply;
    if (resolved.disposition === 'readonly') return retired(reply);
    // Only plain human text translates: the outer-coordination message kinds
    // (proposal/decision/task_update/…) retired with the aggregate. A legacy
    // text message IS a unified input — natural conversation, one input per
    // message, fresh token per post (the legacy post had no idempotency key).
    if (parsed.data.type !== 'text') {
      return retired(reply);
    }
    const posted = await compat.submitRun(resolved, {
      requestKey: `msg:${newEntityId()}`,
      prompt: parsed.data.content,
      actorId: parsed.data.authorId
    });
    if (posted.outcome === 'refused') {
      return reply.code(503).send({
        error: {
          code: 'MESSAGE_REFUSED',
          message: `Message refused: ${posted.code}`,
          requestId: request.id
        }
      });
    }
    if (principal && options.decideSkillUpgrade && parseSkillUpgradeDecision(parsed.data.content)) {
      try {
        await options.decideSkillUpgrade({
          tenantId: principal.user.tenantId,
          userId: principal.user.id,
          collaborationId,
          content: parsed.data.content
        });
      } catch (error) {
        return reply.code(409).send({
          error: {
            code: 'SKILL_UPGRADE_REFUSED',
            message: error instanceof Error ? error.message : 'Skill upgrade decision failed',
            requestId: request.id
          }
        });
      }
    }
    if (posted.outcome === 'retired') return retired(reply);
    drive();
    return reply.code(201).send({ outcome: 'posted', inputId: posted.inputId });
  });

  app.get('/api/v1/collaborations/:collaborationId/messages', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const resolved = await resolveOr404(compat, request, reply, collaborationId);
    if (!resolved) return reply;
    if (!(await canRead(compat, request, resolved)))
      return notFound(reply, 'COLLABORATION_NOT_FOUND');
    const query = request.query as Record<string, string | undefined>;
    const limit = Math.min(Math.max(Number(query['limit'] ?? 50) || 50, 1), 200);
    const afterRaw = Number(query['afterSeq'] ?? 0);
    const afterSeq = Number.isInteger(afterRaw) && afterRaw >= 0 ? afterRaw : 0;
    // The afterSeq cursor keeps the legacy contract ("messages with seq > N")
    // on both dispositions; the compat maps it onto the session event seq for
    // translated handles internally (message seq = event seq + 1).
    const messages = await compat.messages(resolved, {
      readerId: request.sessionPrincipal?.user.id,
      limit,
      afterSeq
    });
    return { messages };
  });

  app.post(
    '/api/v1/collaborations/:collaborationId/messages/:messageId/withdraw',
    async (request, reply) => {
      const { collaborationId } = request.params as { collaborationId: string };
      const compat = requireCompat(reply);
      if (!compat) return reply;
      const resolved = await resolveOr404(compat, request, reply, collaborationId);
      if (!resolved) return reply;
      if (!(await requireAction(compat, request, reply, resolved, 'message.withdraw')))
        return reply;
      // Withdrawal retired with the aggregate: the unified surface keeps the
      // event log append-only (input withdrawal exists only for QUEUED
      // inputs, a different contract). Honest refusal on both dispositions.
      return retired(reply);
    }
  );

  // ---- Events --------------------------------------------------------------------------

  app.get('/api/v1/collaborations/:collaborationId/events', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const resolved = await resolveOr404(compat, request, reply, collaborationId);
    if (!resolved) return reply;
    if (!(await canRead(compat, request, resolved)))
      return notFound(reply, 'COLLABORATION_NOT_FOUND');
    const query = request.query as Record<string, string | undefined>;
    const afterRaw = Number(query['after'] ?? 0);
    const after = Number.isInteger(afterRaw) && afterRaw >= 0 ? afterRaw : 0;
    const limit = Math.min(Math.max(Number(query['limit'] ?? 100) || 100, 1), 500);
    const page = await compat.events(resolved, {
      readerId: request.sessionPrincipal?.user.id,
      after,
      limit
    });
    return collaborationEventsPageSchema.parse({
      events: page.events.map((event) => ({
        collaborationId: event.collaborationId,
        seq: event.seq,
        type: event.type,
        occurredAt: event.occurredAt.toISOString(),
        payload: event.payload
      })),
      cursor: page.events.at(-1)?.seq ?? after,
      head: page.head
    });
  });

  // Live tail of the same event log the paged route reads, as a polling tail:
  // translated handles tail session_events, readonly handles tail
  // collaboration_events, both through the compat's gap-free cursor reads.
  // (The legacy PG store's subscribe was poll-backed internally — same
  // delivery semantics, and the retirement period needs nothing more.)
  app.get('/api/v1/collaborations/:collaborationId/events/stream', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const resolved = await resolveOr404(compat, request, reply, collaborationId);
    if (!resolved) return reply;
    if (!(await canRead(compat, request, resolved)))
      return notFound(reply, 'COLLABORATION_NOT_FOUND');
    const streams = options.maxStreams ?? 32;
    const registry = collaborationEventStreams.get(app)!;
    if (registry.size >= streams)
      return reply.code(503).send({
        error: { code: 'STREAM_LIMIT', message: 'Stream limit reached', requestId: request.id }
      });
    const query = request.query as Record<string, string | undefined>;
    const lastEventId = Number(request.headers['last-event-id']);
    const fromQuery = query['after'] !== undefined ? Number(query['after']) : NaN;
    const start =
      Number.isInteger(fromQuery) && fromQuery >= 0
        ? fromQuery
        : Number.isInteger(lastEventId) && lastEventId >= 0
          ? lastEventId
          : 0;
    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
      'x-request-id': request.id
    });
    let poll: ReturnType<typeof setInterval> | undefined;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      if (poll) clearInterval(poll);
      registry.delete(close);
      reply.raw.end();
    };
    const authorized = async (): Promise<boolean> =>
      (await canRead(compat, request, resolved)) &&
      !(options.revalidateSession && !(await options.revalidateSession(request)));
    let writing = Promise.resolve();
    const write = (payload: string): void => {
      writing = writing
        .then(async () => {
          if (closed) return;
          if (reply.raw.write(payload)) return;
          close();
        })
        .catch(close);
    };
    registry.add(close);
    reply.raw.on('close', close);
    let cursor = start;
    const drain = async (): Promise<number> => {
      if (!(await authorized())) {
        close();
        return 0;
      }
      const page = await compat.events(resolved, {
        readerId: request.sessionPrincipal?.user.id,
        after: cursor,
        limit: 500
      });
      for (const event of page.events) {
        write(
          `event: collaboration-event\nid: ${event.seq}\ndata: ${JSON.stringify({
            collaborationId: event.collaborationId,
            seq: event.seq,
            type: event.type,
            occurredAt: event.occurredAt.toISOString(),
            payload: event.payload
          })}\n\n`
        );
        cursor = event.seq;
      }
      return page.events.length;
    };
    // Backlog first, then the poll cadence: 1s tail, heartbeat when a poll
    // delivered nothing for ~15 consecutive ticks — the legacy stream's
    // user-visible contract.
    await drain().catch(close);
    if (!closed) {
      let quietTicks = 0;
      poll = setInterval(() => {
        void (async () => {
          if (closed) return;
          const delivered = await drain();
          if (closed) return;
          quietTicks = delivered > 0 ? 0 : quietTicks + 1;
          if (quietTicks >= 15) {
            quietTicks = 0;
            write(': heartbeat\n\n');
          }
        })().catch(close);
      }, 1000);
      poll.unref();
    }
  });

  // ---- Runs ----------------------------------------------------------------------------

  app.post('/api/v1/collaborations/:collaborationId/runs', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const parsed = outerRunSubmitSchema.safeParse(request.body);
    if (!parsed.success)
      return invalid(reply, 'INVALID_SUBMISSION', 'Run submission failed schema validation');
    const resolved = await resolveOr404(compat, request, reply, collaborationId);
    if (!resolved) return reply;
    if (!(await requireAction(compat, request, reply, resolved, 'run.submit'))) return reply;
    if (resolved.disposition === 'readonly') return retired(reply);
    // E01 successor: the submitting actor is the server-derived session user
    // and the durable input retains that verified principal.
    const submitted = await compat.submitRun(resolved, {
      requestKey: parsed.data.requestKey,
      prompt: parsed.data.prompt,
      actorId: request.sessionPrincipal!.user.id
    });
    if (submitted.outcome === 'retired') return retired(reply);
    if (submitted.outcome === 'refused') {
      if (submitted.code === 'submission_conflict') {
        return reply.code(409).send({
          error: {
            code: 'IDEMPOTENCY_CONFLICT',
            message: 'Request key already used with a different prompt',
            requestId: request.id
          }
        });
      }
      return reply.code(503).send({
        error: {
          code: 'SUBMISSION_REFUSED',
          message: `Submission refused: ${submitted.code}`,
          requestId: request.id
        }
      });
    }
    // Durable accept only (R09): the scheduler mints the ledger run off the
    // request path, so the honest response carries the accepted input, not a
    // fabricated run id. Legacy consumers of this route were the WS plane;
    // its translated successor (slice b) reads the run from the ledger.
    drive();
    return reply.code(submitted.outcome === 'submitted' ? 202 : 200).send({
      outcome: submitted.outcome,
      inputId: submitted.inputId
    });
  });

  app.get('/api/v1/collaborations/:collaborationId/runs', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const resolved = await resolveOr404(compat, request, reply, collaborationId);
    if (!resolved) return reply;
    if (!(await canRead(compat, request, resolved)))
      return notFound(reply, 'COLLABORATION_NOT_FOUND');
    const query = request.query as Record<string, string | undefined>;
    const limit = Math.min(Math.max(Number(query['limit'] ?? 20) || 20, 1), 100);
    const runs = (await compat.canReadHistoricalSnapshot(
      resolved,
      request.sessionPrincipal?.user.id
    ))
      ? await compat.runs(resolved)
      : [];
    return { runs: runs.slice(-limit) };
  });

  app.get('/api/v1/collaborations/:collaborationId/runs/:runId', async (request, reply) => {
    const { collaborationId, runId } = request.params as { collaborationId: string; runId: string };
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const resolved = await resolveOr404(compat, request, reply, collaborationId);
    if (!resolved) return reply;
    if (!(await canRead(compat, request, resolved))) return notFound(reply, 'RUN_NOT_FOUND');
    const runs = (await compat.canReadHistoricalSnapshot(
      resolved,
      request.sessionPrincipal?.user.id
    ))
      ? await compat.runs(resolved)
      : [];
    const run = runs.find((candidate) => candidate.runId === runId);
    if (!run) return notFound(reply, 'RUN_NOT_FOUND');
    return { run };
  });

  app.post(
    '/api/v1/collaborations/:collaborationId/runs/:runId/command',
    async (request, reply) => {
      const { collaborationId, runId } = request.params as {
        collaborationId: string;
        runId: string;
      };
      const compat = requireCompat(reply);
      if (!compat) return reply;
      const parsed = outerCommandSchema.safeParse(
        (request.body as { command?: unknown } | null)?.command
      );
      if (!parsed.success)
        return invalid(
          reply,
          'INVALID_COMMAND',
          'Command must be one of cancel|interrupt|resume|retry|pause|continue'
        );
      const resolved = await resolveOr404(compat, request, reply, collaborationId);
      if (!resolved) return reply;
      if (!(await requireAction(compat, request, reply, resolved, 'run.command'))) return reply;
      if (resolved.disposition === 'readonly') return retired(reply);
      const commanded = await compat.command(resolved, {
        runId,
        command: parsed.data,
        // Commands retain the verified principal.
        actorId: request.sessionPrincipal!.user.id
      });
      if (commanded.outcome === 'retired') return retired(reply);
      if (commanded.outcome === 'refused') {
        return reply.code(409).send({
          error: {
            code: 'COMMAND_REJECTED',
            message: `Command ${parsed.data} rejected: ${commanded.code}`,
            requestId: request.id
          }
        });
      }
      monitor.record({
        layer: 'L1',
        level: 'info',
        component: 'api',
        name: 'run.commanded',
        message: `Command ${parsed.data} translated to session control (${collaborationId})`,
        requestId: request.id
      });
      drive();
      return { outcome: 'accepted', controlRevision: commanded.controlRevision };
    }
  );

  app.post('/api/v1/collaborations/:collaborationId/runs/:runId/ask', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const parsed = askInputSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, 'INVALID_ASK', 'ask requires a question');
    const resolved = await resolveOr404(compat, request, reply, collaborationId);
    if (!resolved) return reply;
    if (!(await requireAction(compat, request, reply, resolved, 'run.input'))) return reply;
    if (resolved.disposition === 'readonly') return retired(reply);
    // The unified equivalent of a mid-run question is the next input — the
    // scheduler delivers it to the live run where the plane supports steering,
    // else it queues as the next advance. Same durable path as every input.
    const asked = await compat.submitRun(resolved, {
      requestKey: `ask:${newEntityId()}`,
      prompt: parsed.data.question,
      // Trusted-local acts as the session owner (same representation as the
      // runs route): the S03 gate only admits roster principals.
      actorId: request.sessionPrincipal!.user.id
    });
    if (asked.outcome === 'refused') {
      return reply.code(409).send({
        error: {
          code: 'ASK_REJECTED',
          message: `Ask rejected: ${asked.code}`,
          requestId: request.id
        }
      });
    }
    if (asked.outcome === 'retired') return retired(reply);
    drive();
    return { outcome: 'accepted', inputId: asked.inputId };
  });

  app.post('/api/v1/collaborations/:collaborationId/runs/:runId/input', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const parsed = submitInputSchema.safeParse(request.body);
    if (!parsed.success)
      return invalid(reply, 'INVALID_INPUT', 'input requires authorId and answer');
    const principal = request.sessionPrincipal;
    if (principal && parsed.data.authorId !== principal.user.id)
      return actorMismatch(reply, parsed.data.authorId, principal.user.id);
    const resolved = await resolveOr404(compat, request, reply, collaborationId);
    if (!resolved) return reply;
    if (!(await requireAction(compat, request, reply, resolved, 'run.input'))) return reply;
    if (resolved.disposition === 'readonly') return retired(reply);
    // A waiting-run answer is the next session input; approvals unify into
    // the same interaction path (审批统一到 ledger + session_interactions).
    const submitted = await compat.submitRun(resolved, {
      requestKey: `input:${newEntityId()}`,
      prompt: parsed.data.answer,
      actorId: parsed.data.authorId
    });
    if (submitted.outcome === 'refused') {
      return reply.code(409).send({
        error: {
          code: 'INPUT_REJECTED',
          message: `Input rejected: ${submitted.code}`,
          requestId: request.id
        }
      });
    }
    if (submitted.outcome === 'retired') return retired(reply);
    drive();
    return { outcome: 'accepted', inputId: submitted.inputId };
  });
}

/**
 * Per-app stream registries (module-level: one registration per Fastify
 * instance, and the onClose hook needs the same identity).
 */
const collaborationEventStreams = new WeakMap<FastifyInstance, Set<() => void>>();
const registeredApps = new WeakSet<FastifyInstance>();

/** Registered once per app so every stream closes on shutdown. */
function ensureStreamRegistry(app: FastifyInstance): void {
  if (registeredApps.has(app)) return;
  registeredApps.add(app);
  collaborationEventStreams.set(app, new Set());
  app.addHook('onClose', async () => {
    for (const close of [...(collaborationEventStreams.get(app) ?? [])]) close();
  });
}

import type { FastifyInstance, FastifyReply } from 'fastify';
import type { MonitorService } from '@keeco/monitor';
import type {
  CollaborationEvent,
  CollaborationPublic,
  MessagePublic,
  OuterRunPublic,
  ParticipantPublic
} from '@keeco/contracts';
import {
  askInputSchema,
  collaborationCreateSchema,
  collaborationEventsPageSchema,
  collaborationPublicSchema,
  messagePostSchema,
  messagePublicSchema,
  outerCommandSchema,
  outerRunPublicSchema,
  outerRunSubmitSchema,
  participantAddSchema,
  participantPublicSchema,
  submitInputSchema
} from '@keeco/contracts';
import type {
  CollaborationEventRow,
  CollaborationRecord,
  CollaborationService,
  MessageRecord,
  OuterRunPrincipal,
  OuterRunRecord,
  ParticipantRecord
} from '@keeco/collaboration';
import { roleAllowed, type CollaborationAction } from '@keeco/collaboration';
import type { FastifyRequest } from 'fastify';
import { parseSkillUpgradeDecision } from '@keeco/skills';

export interface CollaborationRoutesOptions {
  service: CollaborationService;
  monitor: MonitorService;
  /**
   * Non-blocking execution kick (R09): mutating handlers call it after the
   * durable accept; the app's single-flight pump runs inner dispatch plus the
   * outer convergence pass off the request path.
   */
  kickExecution: () => void;
  /** Concurrent event-stream connections; excess gets 503 STREAM_LIMIT. */
  maxStreams?: number;
  workspaceId?: string;
  revalidateSession?: (request: FastifyRequest) => Promise<boolean>;
  /**
   * E01 server-side principal derivation (HTTP session). The outer run
   * persists it atomically before it becomes claimable; every continuation
   * (retry, waiting_input, resume, rewind, branch rebuild) inherits it.
   * Absent on the trusted-local profile.
   */
  outerPrincipalOf?: (request: FastifyRequest) => OuterRunPrincipal | null;
  decideSkillUpgrade?: (input: {
    tenantId: string;
    userId: string;
    collaborationId: string;
    content: string;
  }) => Promise<void>;
}

function toCollaboration(record: CollaborationRecord): CollaborationPublic {
  return collaborationPublicSchema.parse({
    collaborationId: record.id,
    tenantId: record.tenantId,
    workspaceId: record.workspaceId,
    kind: record.kind,
    purpose: record.purpose,
    title: record.title,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString()
  });
}

function toParticipant(record: ParticipantRecord): ParticipantPublic {
  return participantPublicSchema.parse({
    participantId: record.id,
    collaborationId: record.collaborationId,
    principalType: record.principalType,
    principalId: record.principalId,
    role: record.role,
    scope: record.participantScope,
    status: record.status,
    addedBy: record.addedBy,
    reason: record.reason,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString()
  });
}

function toMessage(record: MessageRecord): MessagePublic {
  return messagePublicSchema.parse({
    messageId: record.id,
    collaborationId: record.collaborationId,
    threadId: record.threadId,
    seq: record.seq,
    type: record.type,
    authorType: record.authorType,
    authorId: record.authorId,
    replyTo: record.replyTo,
    content: record.content,
    withdrawnAt: record.withdrawnAt ? record.withdrawnAt.toISOString() : null,
    createdAt: record.createdAt.toISOString()
  });
}

function toOuterRun(record: OuterRunRecord): OuterRunPublic {
  return outerRunPublicSchema.parse({
    runId: record.id,
    collaborationId: record.collaborationId,
    status: record.status,
    attemptCount: record.attemptCount,
    maxAttempts: record.maxAttempts,
    prompt: record.prompt,
    innerRunId: record.innerRunId,
    continuationRunId: record.continuationRunId,
    branches: record.branches
      ? record.branches.map((branch) => ({
          agentId: branch.agentId,
          innerRunId: branch.innerRunId,
          status: branch.status
        }))
      : null,
    failure: record.failure,
    waiting: record.waiting
      ? { question: record.waiting.question, askedAt: record.waiting.askedAt }
      : null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString()
  });
}

function toEvent(row: CollaborationEventRow): CollaborationEvent {
  return {
    collaborationId: row.collaborationId,
    seq: row.seq,
    type: row.type,
    occurredAt: row.occurredAt.toISOString(),
    payload: row.payload
  };
}

/**
 * Collaboration API: the user-visible lifecycle above the run ledger. Handlers
 * validate, delegate to the coordination service, and kick the single-flight
 * execution pump after mutating requests (never awaiting it, R09); reads stay
 * read-only.
 */
export function registerCollaborationRoutes(
  app: FastifyInstance,
  options: CollaborationRoutesOptions
): void {
  const { service, monitor, kickExecution, outerPrincipalOf } = options;
  const scopeOf = (request: FastifyRequest) =>
    request.sessionPrincipal
      ? {
          tenantId: request.sessionPrincipal.user.tenantId,
          workspaceId: options.workspaceId ?? 'default'
        }
      : undefined;
  const canRead = async (request: FastifyRequest, collaborationId: string): Promise<boolean> => {
    const principal = request.sessionPrincipal;
    if (!principal) return true;
    const record = await service.getCollaboration(collaborationId);
    return (
      record?.tenantId === principal.user.tenantId &&
      record.workspaceId === (options.workspaceId ?? 'default') &&
      (await service.membership(collaborationId, 'human', principal.user.id)) !== null
    );
  };
  const maxStreams = options.maxStreams ?? 32;
  const streams = new Set<() => void>();
  app.addHook('onClose', async () => {
    for (const close of [...streams]) close();
  });

  const invalid = (reply: FastifyReply, code: string, message: string) =>
    reply.code(400).send({ error: { code, message, requestId: reply.request.id } });

  const notFound = (reply: FastifyReply, code: string) =>
    reply.code(404).send({
      error: { code, message: 'Resource not found', requestId: reply.request.id }
    });

  /**
   * Actor binding (S2): once a session is verified, client-declared human
   * principals must be the session user — otherwise any caller could create,
   * speak or answer as someone else. Unguarded (trusted-local profile,
   * `sessionPrincipal` null) requests pass through unchanged.
   */
  const actorMismatch = (reply: FastifyReply, claimed: string, actual: string) =>
    reply.code(403).send({
      error: {
        code: 'ACTOR_MISMATCH',
        message: `Claimed actor ${claimed} does not match session user ${actual}`,
        requestId: reply.request.id
      }
    });

  /**
   * Role gate (S2): with a verified session, mutating actions require an
   * active-or-invited membership whose role admits the action. Checked before
   * existence probes so non-members cannot distinguish 404 from 403.
   * Unguarded (trusted-local) requests pass through.
   */
  const requireAction = async (
    request: FastifyRequest,
    reply: FastifyReply,
    collaborationId: string,
    action: CollaborationAction
  ): Promise<boolean> => {
    const principal = request.sessionPrincipal;
    if (!principal) return true;
    const member = await service.membership(collaborationId, 'human', principal.user.id);
    if (!member || !(await canRead(request, collaborationId))) {
      await reply.code(403).send({
        error: {
          code: 'NOT_PARTICIPANT',
          message: 'Not a participant of this collaboration',
          requestId: request.id
        }
      });
      return false;
    }
    if (!roleAllowed(member.role, action)) {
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

  /** Kick the execution pump; execution and convergence happen off the request path. */
  const drive = (): void => kickExecution();

  app.post('/api/v1/collaborations', async (request, reply) => {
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
    const record = await service.createCollaboration(parsed.data, scopeOf(request));
    return reply.code(201).send({ collaboration: toCollaboration(record) });
  });

  app.get('/api/v1/collaborations', async (request) => {
    const query = request.query as Record<string, string | undefined>;
    const limit = Math.min(Math.max(Number(query['limit'] ?? 20) || 20, 1), 100);
    const afterCreatedAt =
      query['afterCreatedAt'] && !Number.isNaN(Date.parse(query['afterCreatedAt']))
        ? new Date(query['afterCreatedAt'])
        : undefined;
    const afterId = query['afterId'];
    const collaborations = await service.listCollaborations(
      {
        limit,
        ...(request.sessionPrincipal ? { memberId: request.sessionPrincipal.user.id } : {}),
        ...(afterCreatedAt ? { afterCreatedAt, ...(afterId ? { afterId } : {}) } : {})
      },
      scopeOf(request)
    );
    return { collaborations: collaborations.map(toCollaboration) };
  });

  app.get('/api/v1/collaborations/:collaborationId', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
    const record = await service.getCollaboration(collaborationId);
    if (!record || !(await canRead(request, collaborationId)))
      return notFound(reply, 'COLLABORATION_NOT_FOUND');
    return { collaboration: toCollaboration(record) };
  });

  app.post('/api/v1/collaborations/:collaborationId/participants', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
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
    if (!(await requireAction(request, reply, collaborationId, 'participant.add'))) return reply;
    const added = await service.addParticipant({
      collaborationId,
      principalType: parsed.data.principalType,
      principalId: parsed.data.principalId,
      role: parsed.data.role,
      participantScope: parsed.data.scope,
      actorType: parsed.data.actorType,
      actorId: parsed.data.actorId,
      ...(parsed.data.reason ? { reason: parsed.data.reason } : {})
    });
    if (added.outcome === 'rejected') {
      const missing = added.reason === 'collaboration-missing';
      return reply.code(missing ? 404 : 409).send({
        error: {
          code: missing ? 'COLLABORATION_NOT_FOUND' : 'PARTICIPANT_REJECTED',
          message: `Participant add rejected: ${added.reason}`,
          requestId: request.id
        }
      });
    }
    return reply.code(added.outcome === 'added' ? 201 : 200).send({
      outcome: added.outcome,
      participant: toParticipant(added.participant)
    });
  });

  app.get('/api/v1/collaborations/:collaborationId/participants', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
    const record = await service.getCollaboration(collaborationId);
    if (!record || !(await canRead(request, collaborationId)))
      return notFound(reply, 'COLLABORATION_NOT_FOUND');
    const participants = await service.listParticipants(collaborationId);
    return { participants: participants.map(toParticipant) };
  });

  app.post('/api/v1/collaborations/:collaborationId/messages', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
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
    if (!(await requireAction(request, reply, collaborationId, 'message.post'))) return reply;
    const posted = await service.postMessage({
      collaborationId,
      ...(parsed.data.threadId ? { threadId: parsed.data.threadId } : {}),
      type: parsed.data.type,
      authorType: parsed.data.authorType,
      authorId: parsed.data.authorId,
      ...(parsed.data.replyTo !== undefined ? { replyTo: parsed.data.replyTo } : {}),
      content: parsed.data.content
    });
    if (posted.outcome === 'rejected') {
      const missing = posted.reason === 'collaboration-missing';
      return reply.code(missing ? 404 : 400).send({
        error: {
          code: missing ? 'COLLABORATION_NOT_FOUND' : 'INVALID_MESSAGE',
          message: `Message rejected: ${posted.reason}`,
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
    return reply.code(201).send({ outcome: 'posted', message: toMessage(posted.message) });
  });

  app.get('/api/v1/collaborations/:collaborationId/messages', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
    const record = await service.getCollaboration(collaborationId);
    if (!record || !(await canRead(request, collaborationId)))
      return notFound(reply, 'COLLABORATION_NOT_FOUND');
    const query = request.query as Record<string, string | undefined>;
    const limit = Math.min(Math.max(Number(query['limit'] ?? 50) || 50, 1), 200);
    const afterRaw = Number(query['afterSeq'] ?? 0);
    const afterSeq = Number.isInteger(afterRaw) && afterRaw >= 0 ? afterRaw : 0;
    const messages = await service.listMessages(collaborationId, { limit, afterSeq });
    return { messages: messages.map(toMessage) };
  });

  app.post(
    '/api/v1/collaborations/:collaborationId/messages/:messageId/withdraw',
    async (request, reply) => {
      const { collaborationId, messageId } = request.params as {
        collaborationId: string;
        messageId: string;
      };
      if (!(await requireAction(request, reply, collaborationId, 'message.withdraw'))) return reply;
      const withdrawn = await service.withdrawMessage(collaborationId, messageId);
      if (!withdrawn) return notFound(reply, 'MESSAGE_NOT_FOUND');
      return { message: toMessage(withdrawn) };
    }
  );

  app.get('/api/v1/collaborations/:collaborationId/events', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
    const record = await service.getCollaboration(collaborationId);
    if (!record || !(await canRead(request, collaborationId)))
      return notFound(reply, 'COLLABORATION_NOT_FOUND');
    const query = request.query as Record<string, string | undefined>;
    const afterRaw = Number(query['after'] ?? 0);
    const after = Number.isInteger(afterRaw) && afterRaw >= 0 ? afterRaw : 0;
    const limit = Math.min(Math.max(Number(query['limit'] ?? 100) || 100, 1), 500);
    const page = await service.listEvents(collaborationId, after, limit);
    return collaborationEventsPageSchema.parse({
      events: page.events.map(toEvent),
      cursor: page.cursor,
      head: page.head
    });
  });

  // Live tail of the same per-collaboration event log the paged route reads.
  // Each frame carries the persistent seq as the SSE id, so EventSource
  // reconnects resume from Last-Event-ID; ?after= overrides it explicitly.
  app.get('/api/v1/collaborations/:collaborationId/events/stream', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
    const record = await service.getCollaboration(collaborationId);
    if (!record || !(await canRead(request, collaborationId)))
      return notFound(reply, 'COLLABORATION_NOT_FOUND');
    if (streams.size >= maxStreams)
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
    // Snapshot the head before subscribing: the live subscription starts
    // there, so the polling store (PostgreSQL) never re-delivers rows the
    // backlog drain below is about to send. Events appended after the
    // snapshot reach us through the subscription only.
    const { head } = await service.listEvents(collaborationId, 0, 1);
    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
      'x-request-id': request.id
    });
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let closed = false;
    let unsubscribe: () => void = () => {};
    const close = () => {
      if (closed) return;
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      unsubscribe();
      streams.delete(close);
      reply.raw.end();
    };
    let writes = Promise.resolve();
    const write = (event: CollaborationEventRow) => {
      writes = writes
        .then(async () => {
          if (closed) return;
          if (
            !(await canRead(request, collaborationId)) ||
            (options.revalidateSession && !(await options.revalidateSession(request)))
          ) {
            close();
            return;
          }
          writeAuthorized(event);
        })
        .catch(close);
    };
    const writeAuthorized = (event: CollaborationEventRow) => {
      if (closed) return;
      if (
        !reply.raw.write(
          `event: collaboration-event\nid: ${event.seq}\ndata: ${JSON.stringify(toEvent(event))}\n\n`
        )
      )
        close();
    };
    // Subscribe (from the snapshotted head) before draining the backlog so
    // nothing appended in between is lost; live events arriving during the
    // drain are buffered and flushed after it, deduplicated against the
    // drained cursor.
    let draining = true;
    const buffered: CollaborationEventRow[] = [];
    unsubscribe = service.subscribeEvents(collaborationId, head, (events) => {
      if (draining) buffered.push(...events);
      else for (const event of events) write(event);
    });
    streams.add(close);
    reply.raw.on('close', close);
    void (async () => {
      try {
        let cursor = start;
        for (;;) {
          const page = await service.listEvents(collaborationId, cursor, 500);
          if (!page.events.length) break;
          cursor = page.cursor;
          for (const event of page.events) write(event);
          if (page.events.length < 500) break;
        }
        draining = false;
        for (const event of buffered) if (event.seq > cursor) write(event);
      } catch {
        close();
      }
    })();
    if (!closed) {
      heartbeat = setInterval(() => {
        void (async () => {
          if (
            !(await canRead(request, collaborationId)) ||
            (options.revalidateSession && !(await options.revalidateSession(request)))
          )
            return close();
          if (!closed && !reply.raw.write(': heartbeat\n\n')) close();
        })().catch(close);
      }, 15000);
      heartbeat.unref();
    }
  });

  app.post('/api/v1/collaborations/:collaborationId/runs', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
    const parsed = outerRunSubmitSchema.safeParse(request.body);
    if (!parsed.success)
      return invalid(reply, 'INVALID_SUBMISSION', 'Run submission failed schema validation');
    if (!(await requireAction(request, reply, collaborationId, 'run.submit'))) return reply;
    // E01: the outer run carries the authenticated session principal from the
    // first durable write; inner submissions inherit it through the ledger.
    const submitted = await service.submitRun({
      collaborationId,
      ...parsed.data,
      ...(outerPrincipalOf ? { principal: outerPrincipalOf(request) } : {})
    });
    if (submitted.outcome === 'rejected-model') {
      return reply
        .code(
          submitted.reason === 'missing_service' || submitted.reason === 'model_unavailable'
            ? 503
            : 403
        )
        .send({
          error: {
            code: 'MODEL_SELECTION_REFUSED',
            message: submitted.reason,
            requestId: request.id
          }
        });
    }
    if (submitted.outcome === 'rejected-agents') {
      return invalid(
        reply,
        'INVALID_SUBMISSION',
        'agents must list 1–8 unique agent ids when present'
      );
    }
    if (submitted.outcome === 'rejected-plugin-plan') {
      return invalid(
        reply,
        'PLUGIN_PLAN_REQUIRED',
        'published Agent plugins require a confirmed entry plan'
      );
    }
    if (submitted.outcome === 'conflict') {
      return reply.code(409).send({
        error: {
          code: 'IDEMPOTENCY_CONFLICT',
          message: 'Request key already used with a different prompt',
          requestId: request.id
        }
      });
    }
    // Durable accept only (R09): the pump converges the outer record in the
    // background; the response carries the accepted state and progress
    // arrives via the run view and the event log.
    drive();
    const run = await service.getOuterRun(submitted.run.id);
    return reply.code(submitted.outcome === 'created' ? 202 : 200).send({
      outcome: submitted.outcome,
      run: toOuterRun(run ?? submitted.run)
    });
  });

  app.get('/api/v1/collaborations/:collaborationId/runs', async (request, reply) => {
    const { collaborationId } = request.params as { collaborationId: string };
    const record = await service.getCollaboration(collaborationId);
    if (!record || !(await canRead(request, collaborationId)))
      return notFound(reply, 'COLLABORATION_NOT_FOUND');
    const query = request.query as Record<string, string | undefined>;
    const limit = Math.min(Math.max(Number(query['limit'] ?? 20) || 20, 1), 100);
    const outerRuns = await service.listOuterRuns(collaborationId, limit);
    return { runs: outerRuns.map(toOuterRun) };
  });

  app.get('/api/v1/collaborations/:collaborationId/runs/:runId', async (request, reply) => {
    const { collaborationId, runId } = request.params as { collaborationId: string; runId: string };
    const run = await service.getOuterRun(runId);
    if (
      !run ||
      run.collaborationId !== collaborationId ||
      !(await canRead(request, collaborationId))
    )
      return notFound(reply, 'RUN_NOT_FOUND');
    return { run: toOuterRun(run) };
  });

  app.post(
    '/api/v1/collaborations/:collaborationId/runs/:runId/command',
    async (request, reply) => {
      const { collaborationId, runId } = request.params as {
        collaborationId: string;
        runId: string;
      };
      const parsed = outerCommandSchema.safeParse(
        (request.body as { command?: unknown } | null)?.command
      );
      if (!parsed.success)
        return invalid(
          reply,
          'INVALID_COMMAND',
          'Command must be one of cancel|interrupt|resume|retry|pause|continue'
        );
      if (!(await requireAction(request, reply, collaborationId, 'run.command'))) return reply;
      const run = await service.getOuterRun(runId);
      if (!run || run.collaborationId !== collaborationId) return notFound(reply, 'RUN_NOT_FOUND');
      const commanded = await service.command(runId, parsed.data);
      if (commanded.outcome === 'rejected') {
        return reply.code(409).send({
          error: {
            code: 'COMMAND_REJECTED',
            message: `Command ${parsed.data} rejected: ${commanded.reason}`,
            requestId: request.id
          }
        });
      }
      monitor.record({
        layer: 'L1',
        level: 'info',
        component: 'api',
        name: 'run.commanded',
        message: `Command ${parsed.data} on outer run ${runId}`,
        requestId: request.id
      });
      drive();
      const after = await service.getOuterRun(runId);
      return { outcome: 'accepted', run: toOuterRun(after ?? commanded.run) };
    }
  );

  app.post('/api/v1/collaborations/:collaborationId/runs/:runId/ask', async (request, reply) => {
    const { collaborationId, runId } = request.params as { collaborationId: string; runId: string };
    const parsed = askInputSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, 'INVALID_ASK', 'ask requires a question');
    if (!(await requireAction(request, reply, collaborationId, 'run.input'))) return reply;
    const run = await service.getOuterRun(runId);
    if (!run || run.collaborationId !== collaborationId) return notFound(reply, 'RUN_NOT_FOUND');
    const asked = await service.askInput(runId, parsed.data.question);
    if (asked.outcome === 'rejected') {
      return reply.code(409).send({
        error: {
          code: 'ASK_REJECTED',
          message: `Ask rejected: ${asked.reason}`,
          requestId: request.id
        }
      });
    }
    return { outcome: 'accepted', run: toOuterRun(asked.run) };
  });

  app.post('/api/v1/collaborations/:collaborationId/runs/:runId/input', async (request, reply) => {
    const { collaborationId, runId } = request.params as { collaborationId: string; runId: string };
    const parsed = submitInputSchema.safeParse(request.body);
    if (!parsed.success)
      return invalid(reply, 'INVALID_INPUT', 'input requires authorId and answer');
    const principal = request.sessionPrincipal;
    if (principal && parsed.data.authorId !== principal.user.id)
      return actorMismatch(reply, parsed.data.authorId, principal.user.id);
    if (!(await requireAction(request, reply, collaborationId, 'run.input'))) return reply;
    const run = await service.getOuterRun(runId);
    if (!run || run.collaborationId !== collaborationId) return notFound(reply, 'RUN_NOT_FOUND');
    const submitted = await service.submitInput(runId, parsed.data);
    if (submitted.outcome === 'rejected') {
      return reply.code(409).send({
        error: {
          code: 'INPUT_REJECTED',
          message: `Input rejected: ${submitted.reason}`,
          requestId: request.id
        }
      });
    }
    drive();
    const after = await service.getOuterRun(runId);
    return { outcome: 'accepted', run: toOuterRun(after ?? submitted.run) };
  });
}

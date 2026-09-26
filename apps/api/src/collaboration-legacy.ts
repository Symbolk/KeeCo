import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { MonitorService } from '@keeco/monitor';
import type {
  CollaborationEventRow,
  CollaborationRecord,
  CollaborationService,
  ParticipantRecord
} from '@keeco/collaboration';
import { roleAllowed } from '@keeco/collaboration';
import type { SessionGuard, SessionPrincipal } from './session-auth.js';
import {
  projectedLegacyRunOutputDeltas,
  projectedLegacyRunView,
  toLegacyRunView
} from './collaboration-ws.js';

/**
 * Legacy frontend REST read models under /api/self/v1 (P06 step 1): the
 * collaboration list/detail, collaborators, threads, message/event history and
 * run read projections the old client queries directly
 * (src/client/shared/api/endpoints.ts collaborationsApi/collaborationRunsApi).
 *
 * Read-only except the legacy rename (P19 batch 24, CAS-gated against the
 * collaborations.version column); other mutations keep their own tasks
 * (create → unified surface, memory → P16, plugins → P10/P12,
 * usage/activities → P09/P18). Fields the
 * KeeCo domain does not carry are projected with documented constants
 * (triggerKind/triggerId/executionMode), never fabricated per-request state.
 *
 * Authorization mirrors the WS layer: with identity active the session user
 * must be a non-removed member to read a collaboration, and list endpoints are
 * filtered to their memberships; trusted-local (no database) stays ungated.
 */

const MAIN_THREAD_ID = ':main';
const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 200;

export interface CollaborationLegacyRoutesOptions {
  service: CollaborationService;
  monitor: MonitorService;
  /** Present only when identity is active; trusted-local profiles pass null. */
  guard: SessionGuard | null;
  workspaceId?: string;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function listLimit(raw: string, fallback = DEFAULT_LIST_LIMIT): number | null {
  if (!raw) return fallback;
  if (!/^\d{1,4}$/.test(raw)) return null;
  const value = Number(raw);
  return value >= 1 && value <= MAX_LIST_LIMIT ? value : null;
}

function cursorSeq(raw: string): number | null {
  if (!raw) return 0;
  if (!/^\d{1,10}$/.test(raw)) return null;
  return Number(raw);
}

function flatError(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  code: string,
  message: string
): FastifyReply {
  return reply.code(status).send({ error: { code, message, requestId: request.id } });
}

/** The legacy principal view; domain principal types match the client union. */
function principalView(type: ParticipantRecord['principalType'], id: string) {
  return { type, id };
}

function toCollaborationView(
  record: CollaborationRecord,
  owner: ParticipantRecord | null
): Record<string, unknown> {
  return {
    collaborationId: record.id,
    kind: record.kind,
    name: record.title,
    status: 'active',
    purpose: record.purpose,
    createdBy: owner
      ? principalView(owner.principalType, owner.principalId)
      : principalView('service', 'keeco'),
    version: record.version,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString()
  };
}

/** Legacy event envelope (CollaborationEventView); actor is explicit per event. */
function toEventView(
  event: CollaborationEventRow,
  actorType: ParticipantRecord['principalType'],
  actorId: string
): Record<string, unknown> {
  return {
    eventId: `${event.collaborationId}:${event.seq}`,
    collaborationId: event.collaborationId,
    sequence: event.seq,
    type: event.type,
    actor: principalView(actorType, actorId),
    payload: event.payload,
    occurredAt: event.occurredAt.toISOString()
  };
}

function toCollaboratorView(record: ParticipantRecord): Record<string, unknown> {
  return {
    collaborationId: record.collaborationId,
    principal: principalView(record.principalType, record.principalId),
    // No profile store at this layer; the id is the honest display label.
    displayName: record.principalId,
    role: record.role,
    scope: record.participantScope,
    scopeId: '',
    status: record.status,
    addedBy: principalView('human', record.addedBy),
    reason: record.reason ?? '',
    joinedAt: record.createdAt.toISOString(),
    ...(record.status === 'removed' ? { leftAt: record.updatedAt.toISOString() } : {})
  };
}

/** Run view plus the history-item message the legacy state list expects. */
export function registerCollaborationLegacyRoutes(
  app: FastifyInstance,
  options: CollaborationLegacyRoutesOptions
): void {
  const { service, monitor, guard } = options;

  /** Session user when identity is active; null on the trusted-local profile. */
  const principalOf = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<SessionPrincipal | null> => {
    if (!guard) return null;
    return guard.require(request, reply);
  };

  /**
   * Membership gate for collaboration-scoped reads. Returns true when the read
   * may proceed; otherwise the 403 envelope is already sent.
   */
  const memberOrForbidden = async (
    request: FastifyRequest,
    reply: FastifyReply,
    principal: SessionPrincipal | null,
    collaborationId: string
  ): Promise<boolean> => {
    if (!principal) return true;
    const member = await service.membership(collaborationId, 'human', principal.user.id);
    const record = await service.getCollaboration(collaborationId);
    if (
      member?.status === 'active' &&
      record?.tenantId === principal.user.tenantId &&
      record.workspaceId === (options.workspaceId ?? 'default')
    )
      return true;
    await flatError(reply, request, 403, 'forbidden', 'not a participant of this collaboration');
    return false;
  };

  const participantManagerOrForbidden = async (
    request: FastifyRequest,
    reply: FastifyReply,
    principal: SessionPrincipal | null,
    collaborationId: string
  ): Promise<boolean> => {
    if (!principal) return true;
    const record = await service.getCollaboration(collaborationId);
    const member = await service.membership(collaborationId, 'human', principal.user.id);
    if (
      record?.tenantId === principal.user.tenantId &&
      record.workspaceId === (options.workspaceId ?? 'default') &&
      member &&
      roleAllowed(member.role, 'participant.add')
    )
      return true;
    await flatError(reply, request, 403, 'forbidden', 'not allowed to manage collaborators');
    return false;
  };

  const ownerOf = async (collaborationId: string): Promise<ParticipantRecord | null> => {
    const participants = await service.listParticipants(collaborationId);
    return (
      participants.find((p) => p.role === 'owner' && p.status !== 'removed') ??
      participants.find((p) => p.status !== 'removed') ??
      null
    );
  };

  // GET /api/self/v1/collaborations?limit → ListResponse<CollaborationView>
  app.get('/api/self/v1/collaborations', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (guard && !principal) return reply;
    const query = request.query as Record<string, string | undefined>;
    const limit = listLimit(text(query['limit']));
    if (limit === null)
      return flatError(reply, request, 400, 'invalid_query', 'limit must be 1–200');
    const records = await service.listCollaborations(
      { limit: MAX_LIST_LIMIT, ...(principal ? { memberId: principal.user.id } : {}) },
      principal
        ? { tenantId: principal.user.tenantId, workspaceId: options.workspaceId ?? 'default' }
        : undefined
    );
    const data: Record<string, unknown>[] = [];
    for (const record of records) {
      if (data.length >= limit) break;
      if (
        principal &&
        (await service.membership(record.id, 'human', principal.user.id))?.status !== 'active'
      )
        continue;
      data.push(toCollaborationView(record, await ownerOf(record.id)));
    }
    return { data };
  });

  // GET /api/self/v1/collaboration?collaborationId → CollaborationView
  app.get('/api/self/v1/collaboration', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (guard && !principal) return reply;
    const query = request.query as Record<string, string | undefined>;
    const collaborationId = text(query['collaborationId']);
    if (!collaborationId)
      return flatError(reply, request, 400, 'invalid_query', 'collaborationId is required');
    const record = await service.getCollaboration(collaborationId);
    if (!record)
      return flatError(reply, request, 404, 'collaboration_not_found', 'no such collaboration');
    if (!(await memberOrForbidden(request, reply, principal, collaborationId))) return reply;
    return toCollaborationView(record, await ownerOf(collaborationId));
  });

  /**
   * POST /api/self/v1/collaborations/rename → { collaboration, event }
   * (legacy CAS contract: { collaborationId, name, expectedVersion,
   * expectedName? }). The version guard lives in the store (migration 0067
   * added the collaborations.version column); a stale expectedVersion or a
   * drifted expectedName both surface as an honest 409, never a faked echo.
   * Ownership-level action: only the active owner participant may rename.
   */
  app.post('/api/self/v1/collaborations/rename', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (guard && !principal) return reply;
    const body = (request.body ?? {}) as Record<string, unknown>;
    const collaborationId = text(body['collaborationId']);
    const name = text(body['name']);
    const expectedVersionRaw = body['expectedVersion'];
    const expectedVersion =
      typeof expectedVersionRaw === 'number' &&
      Number.isInteger(expectedVersionRaw) &&
      expectedVersionRaw >= 1
        ? expectedVersionRaw
        : null;
    if (!collaborationId || !name || expectedVersion === null)
      return flatError(
        reply,
        request,
        400,
        'invalid_rename',
        'collaborationId, name and a positive integer expectedVersion are required'
      );
    const record = await service.getCollaboration(collaborationId);
    if (!record)
      return flatError(reply, request, 404, 'collaboration_not_found', 'no such collaboration');
    if (!(await memberOrForbidden(request, reply, principal, collaborationId))) return reply;
    const actorId = principal?.user.id ?? 'keeco';
    const owner = await ownerOf(collaborationId);
    // Ownership-level action; only enforceable when the session identity is
    // active — trusted-local profiles stay ungated like the rest of this
    // module.
    if (
      principal &&
      owner &&
      owner.principalType === 'human' &&
      owner.principalId !== principal.user.id
    )
      return flatError(reply, request, 403, 'forbidden', 'only the collaboration owner may rename');
    const expectedName = text(body['expectedName']);
    const renamed = await service.renameCollaboration({
      collaborationId,
      title: name,
      expectedVersion,
      ...(expectedName ? { expectedTitle: expectedName } : {}),
      actorType: 'human',
      actorId
    });
    if (renamed.outcome === 'version-mismatch')
      return flatError(
        reply,
        request,
        409,
        'version_conflict',
        'collaboration changed since expectedVersion; refetch and retry'
      );
    if (renamed.outcome === 'not-found')
      return flatError(reply, request, 404, 'collaboration_not_found', 'no such collaboration');
    return {
      collaboration: toCollaborationView(renamed.record, owner),
      event: toEventView(renamed.event, 'human', actorId)
    };
  });

  // GET /api/self/v1/collaborators?collaborationId → ListResponse<CollaboratorView>
  app.get('/api/self/v1/collaborators', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (guard && !principal) return reply;
    const query = request.query as Record<string, string | undefined>;
    const collaborationId = text(query['collaborationId']);
    if (!collaborationId)
      return flatError(reply, request, 400, 'invalid_query', 'collaborationId is required');
    if (!(await service.getCollaboration(collaborationId)))
      return flatError(reply, request, 404, 'collaboration_not_found', 'no such collaboration');
    if (!(await memberOrForbidden(request, reply, principal, collaborationId))) return reply;
    const participants = await service.listParticipants(collaborationId);
    return { data: participants.map(toCollaboratorView) };
  });

  // POST /api/self/v1/collaborators → add a collaborator (legacy wire shape)
  app.post('/api/self/v1/collaborators', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (guard && !principal) return reply;
    const body = (request.body ?? {}) as Record<string, string | undefined>;
    const collaborationId = text(body['collaborationId']);
    const principalType = text(body['principalType']);
    const principalId = text(body['principalId']);
    const role = text(body['role']);
    const scope = text(body['scope']);
    const scopeId = text(body['scopeId']) || '';
    const reason = text(body['reason']) || '';
    if (!collaborationId || !principalId)
      return flatError(
        reply,
        request,
        400,
        'invalid_request',
        'collaborationId and principalId are required'
      );
    if (!(await service.getCollaboration(collaborationId)))
      return flatError(reply, request, 404, 'collaboration_not_found', 'no such collaboration');
    if (!(await participantManagerOrForbidden(request, reply, principal, collaborationId)))
      return reply;
    const actorType: 'human' | 'agent' | 'service' = 'human';
    const actorId = principal ? principal.user.id : '';
    const result = await service.addParticipant({
      collaborationId,
      principalType: principalType === 'agent' ? 'agent' : 'human',
      principalId,
      role: (['owner', 'coordinator', 'contributor', 'reviewer', 'observer'].includes(role)
        ? role
        : 'contributor') as ParticipantRecord['role'],
      participantScope: (['collaboration', 'plan', 'task'].includes(scope)
        ? scope
        : 'collaboration') as ParticipantRecord['participantScope'],
      actorType,
      actorId,
      ...(reason !== '' ? { reason } : {})
    });
    if (result.outcome === 'rejected')
      return flatError(reply, request, 403, 'participant_refused', result.reason);
    void scopeId;
    return reply.code(201).send({ collaborator: toCollaboratorView(result.participant) });
  });

  // POST /api/self/v1/collaborators/join → return an existing invitation;
  // knowledge of a collaboration ID must not create a new membership.
  app.post('/api/self/v1/collaborators/join', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (guard && !principal) return reply;
    const body = (request.body ?? {}) as Record<string, string | undefined>;
    const collaborationId = text(body['collaborationId']);
    if (!collaborationId)
      return flatError(reply, request, 400, 'invalid_request', 'collaborationId is required');
    const record = await service.getCollaboration(collaborationId);
    if (!record)
      return flatError(reply, request, 404, 'collaboration_not_found', 'no such collaboration');
    if (principal) {
      const member = await service.membership(collaborationId, 'human', principal.user.id);
      if (
        record.tenantId !== principal.user.tenantId ||
        record.workspaceId !== (options.workspaceId ?? 'default') ||
        !member
      )
        return flatError(reply, request, 403, 'forbidden', 'no invitation to this collaboration');
      return reply.code(200).send({ collaborator: toCollaboratorView(member) });
    }
    const result = await service.addParticipant({
      collaborationId,
      principalType: 'human',
      principalId: '',
      role: 'contributor',
      participantScope: 'collaboration',
      actorType: 'human',
      actorId: ''
    });
    if (result.outcome === 'rejected')
      return flatError(reply, request, 403, 'participant_refused', result.reason);
    return reply.code(201).send({ collaborator: toCollaboratorView(result.participant) });
  });

  // POST /api/self/v1/collaborators/remove → mark a collaborator removed
  app.post('/api/self/v1/collaborators/remove', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (guard && !principal) return reply;
    const body = (request.body ?? {}) as Record<string, string | undefined>;
    const collaborationId = text(body['collaborationId']);
    const principalType = text(body['principalType']);
    const principalId = text(body['principalId']);
    if (!collaborationId || !principalId)
      return flatError(
        reply,
        request,
        400,
        'invalid_request',
        'collaborationId and principalId are required'
      );
    if (!(await service.getCollaboration(collaborationId)))
      return flatError(reply, request, 404, 'collaboration_not_found', 'no such collaboration');
    if (!(await participantManagerOrForbidden(request, reply, principal, collaborationId)))
      return reply;
    const removed = await service.removeParticipant({
      collaborationId,
      principalType: principalType === 'agent' ? 'agent' : 'human',
      principalId,
      actorType: 'human',
      actorId: principal ? principal.user.id : '',
      now: new Date()
    });
    if (!removed)
      return flatError(reply, request, 404, 'participant_not_found', 'no such active participant');
    return reply.send({ collaborator: toCollaboratorView(removed) });
  });

  // GET /api/self/v1/collaboration-threads?collaborationId → main thread view
  app.get('/api/self/v1/collaboration-threads', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (guard && !principal) return reply;
    const query = request.query as Record<string, string | undefined>;
    const collaborationId = text(query['collaborationId']);
    if (!collaborationId)
      return flatError(reply, request, 400, 'invalid_query', 'collaborationId is required');
    const record = await service.getCollaboration(collaborationId);
    if (!record)
      return flatError(reply, request, 404, 'collaboration_not_found', 'no such collaboration');
    if (!(await memberOrForbidden(request, reply, principal, collaborationId))) return reply;
    // Threads are not a KeeCo entity; the main thread is synthesized from
    // the collaboration row, exactly as the legacy create response embeds it.
    const owner = await ownerOf(collaborationId);
    return {
      data: [
        {
          threadId: MAIN_THREAD_ID,
          collaborationId,
          type: 'main',
          title: record.title,
          status: 'active',
          createdBy: owner
            ? principalView(owner.principalType, owner.principalId)
            : principalView('service', 'keeco'),
          version: 1,
          createdAt: record.createdAt.toISOString(),
          updatedAt: record.updatedAt.toISOString()
        }
      ]
    };
  });

  // GET /api/self/v1/collaboration-messages?collaborationId&threadId&afterSequence
  app.get('/api/self/v1/collaboration-messages', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (guard && !principal) return reply;
    const query = request.query as Record<string, string | undefined>;
    const collaborationId = text(query['collaborationId']);
    const threadId = text(query['threadId']) || MAIN_THREAD_ID;
    const afterSequence = cursorSeq(text(query['afterSequence']));
    if (!collaborationId)
      return flatError(reply, request, 400, 'invalid_query', 'collaborationId is required');
    if (afterSequence === null)
      return flatError(reply, request, 400, 'invalid_query', 'afterSequence must be numeric');
    if (!(await service.getCollaboration(collaborationId)))
      return flatError(reply, request, 404, 'collaboration_not_found', 'no such collaboration');
    if (!(await memberOrForbidden(request, reply, principal, collaborationId))) return reply;
    const messages = await service.listMessages(collaborationId, {
      limit: MAX_LIST_LIMIT,
      afterSeq: afterSequence
    });
    const data = messages
      .filter((message) => message.threadId === threadId)
      .map((message) => ({
        messageId: message.id,
        collaborationId: message.collaborationId,
        threadId: message.threadId,
        sequence: message.seq,
        author: principalView(message.authorType, message.authorId),
        type: message.type,
        content: message.content,
        replyToMessageId: message.replyTo ?? '',
        createdAt: message.createdAt.toISOString(),
        ...(message.withdrawnAt ? { withdrawnAt: message.withdrawnAt.toISOString() } : {})
      }));
    return { data };
  });

  // GET /api/self/v1/collaboration-events?collaborationId&afterSequence
  app.get('/api/self/v1/collaboration-events', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (guard && !principal) return reply;
    const query = request.query as Record<string, string | undefined>;
    const collaborationId = text(query['collaborationId']);
    const afterSequence = cursorSeq(text(query['afterSequence']));
    if (!collaborationId)
      return flatError(reply, request, 400, 'invalid_query', 'collaborationId is required');
    if (afterSequence === null)
      return flatError(reply, request, 400, 'invalid_query', 'afterSequence must be numeric');
    if (!(await service.getCollaboration(collaborationId)))
      return flatError(reply, request, 404, 'collaboration_not_found', 'no such collaboration');
    if (!(await memberOrForbidden(request, reply, principal, collaborationId))) return reply;
    const page = await service.listEvents(collaborationId, afterSequence, MAX_LIST_LIMIT);
    return {
      data: page.events.map((event) => ({
        eventId: `${event.collaborationId}:${event.seq}`,
        collaborationId: event.collaborationId,
        sequence: event.seq,
        type: event.type,
        actor: principalView('service', 'keeco'),
        payload: event.payload,
        occurredAt: event.occurredAt.toISOString()
      }))
    };
  });

  // GET /api/self/v1/collaboration-runs?limit → ListResponse<CollaborationSummaryView>
  app.get('/api/self/v1/collaboration-runs', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (guard && !principal) return reply;
    const query = request.query as Record<string, string | undefined>;
    const limit = listLimit(text(query['limit']), 20);
    if (limit === null)
      return flatError(reply, request, 400, 'invalid_query', 'limit must be 1–200');
    const agentId = text(query['agentId']);
    const afterUpdatedAt = text(query['afterUpdatedAt']);
    const afterId = text(query['afterId']);
    const records = await service.listCollaborations(
      { limit: MAX_LIST_LIMIT, ...(principal ? { memberId: principal.user.id } : {}) },
      principal
        ? { tenantId: principal.user.tenantId, workspaceId: options.workspaceId ?? 'default' }
        : undefined
    );
    const data: Record<string, unknown>[] = [];
    for (const record of records) {
      if (data.length >= limit) break;
      if (afterUpdatedAt && afterId) {
        const boundary = Date.parse(afterUpdatedAt);
        const newer =
          Number.isFinite(boundary) &&
          (record.updatedAt.getTime() > boundary ||
            (record.updatedAt.getTime() === boundary && record.id > afterId));
        if (newer) continue;
      }
      if (
        principal &&
        (await service.membership(record.id, 'human', principal.user.id))?.status !== 'active'
      )
        continue;
      const [latest] = await service.listOuterRuns(record.id, 1);
      // The summary is a runs projection: collaborations without any run are
      // outside this endpoint's contract.
      if (!latest) continue;
      if (agentId && !(latest.branches ?? []).some((branch) => branch.agentId === agentId))
        continue;
      const view = toLegacyRunView(latest, await service.runObservations(latest.id));
      data.push({
        collaborationId: record.id,
        mainThreadId: MAIN_THREAD_ID,
        purpose: record.purpose,
        triggerKind: 'interactive',
        triggerId: '',
        executionMode: 'interactive',
        title: record.title,
        message: latest.prompt,
        goal: view['goal'],
        status: latest.status,
        latestRunId: latest.id,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString()
      });
    }
    return { data };
  });

  // GET /api/self/v1/collaboration-state?collaborationId(&before…&limit)
  app.get('/api/self/v1/collaboration-state', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (guard && !principal) return reply;
    const query = request.query as Record<string, string | undefined>;
    const collaborationId = text(query['collaborationId']);
    if (!collaborationId)
      return flatError(reply, request, 400, 'invalid_query', 'collaborationId is required');
    const limit = listLimit(text(query['limit']), 20);
    if (limit === null)
      return flatError(reply, request, 400, 'invalid_query', 'limit must be 1–200');
    const beforeCreatedAt = text(query['beforeCreatedAt']);
    const beforeRunId = text(query['beforeRunId']);
    const record = await service.getCollaboration(collaborationId);
    if (!record)
      return flatError(reply, request, 404, 'collaboration_not_found', 'no such collaboration');
    if (!(await memberOrForbidden(request, reply, principal, collaborationId))) return reply;
    let runs = await service.listOuterRuns(collaborationId, MAX_LIST_LIMIT);
    if (beforeCreatedAt && beforeRunId) {
      const boundary = Date.parse(beforeCreatedAt);
      if (Number.isFinite(boundary))
        runs = runs.filter(
          (run) =>
            run.createdAt.getTime() < boundary ||
            (run.createdAt.getTime() === boundary && run.id < beforeRunId)
        );
    }
    const page = runs.slice(0, limit);
    const last = page.at(-1);
    const outputDeltas = await projectedLegacyRunOutputDeltas(
      service,
      collaborationId,
      page.map((run) => run.id)
    );
    const projectedRuns = [];
    for (const run of page)
      projectedRuns.push({
        ...(await projectedLegacyRunView(service, run, outputDeltas.get(run.id))),
        message: run.prompt
      });
    return {
      collaborationId,
      title: record.title,
      mainThreadId: MAIN_THREAD_ID,
      purpose: record.purpose,
      triggerKind: 'interactive',
      triggerId: '',
      executionMode: 'interactive',
      runs: projectedRuns,
      hasMoreRuns: runs.length > page.length,
      ...(last
        ? { nextRunCursor: { createdAt: last.createdAt.toISOString(), runId: last.id } }
        : {}),
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString()
    };
  });

  // GET /api/self/v1/collaboration-run?collaborationId&runId → CollaborationRunView
  app.get('/api/self/v1/collaboration-run', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (guard && !principal) return reply;
    const query = request.query as Record<string, string | undefined>;
    const collaborationId = text(query['collaborationId']);
    const runId = text(query['runId']);
    if (!collaborationId || !runId)
      return flatError(
        reply,
        request,
        400,
        'invalid_query',
        'collaborationId and runId are required'
      );
    if (!(await service.getCollaboration(collaborationId)))
      return flatError(reply, request, 404, 'collaboration_not_found', 'no such collaboration');
    if (!(await memberOrForbidden(request, reply, principal, collaborationId))) return reply;
    const run = await service.getOuterRun(runId);
    if (!run || run.collaborationId !== collaborationId)
      return flatError(reply, request, 404, 'run_not_found', 'no such run in this collaboration');
    monitor.record({
      layer: 'L5',
      level: 'info',
      component: 'api',
      name: 'collaboration.legacy.run_read',
      message: `Legacy collaboration run read model served (${collaborationId})`
    });
    const outputDeltas = await projectedLegacyRunOutputDeltas(service, collaborationId, [run.id]);
    return projectedLegacyRunView(service, run, outputDeltas.get(run.id));
  });
}

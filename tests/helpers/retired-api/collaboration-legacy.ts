import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { MonitorService } from '@keeco/monitor';
import type { MessagePublic, ParticipantPublic } from '@keeco/contracts';
import type { SessionGuard, SessionPrincipal } from '../../../apps/api/src/session-auth.js';
import { toLegacyRunView } from './collaboration-ws.js';
import {
  CollaborationCompat,
  type LegacyCollaborationEnvelope,
  type LegacyCollaborationHandle
} from './collaboration-compat.js';

/**
 * Legacy frontend REST read models under /api/self/v1, US11 slice (a) shape:
 * the old client's collaboration queries (src/client/shared/api/endpoints.ts
 * collaborationsApi/collaborationRunsApi) translated onto the unified Session
 * surface through the compat layer — no CollaborationService anywhere in this
 * path. Unbound history is read-only and subject to its recorded audience;
 * translated handles project session facts into the legacy views; writes that
 * have no unified equivalent (rename on readonly rows, withdrawals) refuse
 * honestly with the retirement notice.
 *
 * Every request requires a verified Session principal and active membership.
 * Anonymous reads fail 401 even without identity wiring; authenticated reads
 * without a database return the bounded 503 storage-unavailable response.
 */

const MAIN_THREAD_ID = ':main';
const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 200;

export interface CollaborationLegacyRoutesOptions {
  compat: () => CollaborationCompat | null;
  monitor: MonitorService;
  /** Present only when identity is active; trusted-local profiles pass null. */
  guard: SessionGuard | null;
  workspaceId?: string;
  /** Tenant used on the trusted-local profile (no session principal). */
  defaultTenantId?: string;
  /**
   * Narrow structural observation port (readonly fidelity): the run-view
   * projection the legacy client expects for HISTORICAL rows. Retires with
   * the observation migration in slice (c); translated handles pass null.
   */
  observations?: { runView(runId: string): Promise<unknown> } | null;
}

interface LegacyOutputDelta {
  sequence: number;
  kind: 'answer' | 'reasoning' | 'message';
  turn: number;
  text: string;
  createdAt: string;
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
function principalView(type: string, id: string) {
  return { type, id };
}

function toCollaborationView(
  envelope: LegacyCollaborationEnvelope,
  owner: ParticipantPublic | null
): Record<string, unknown> {
  return {
    collaborationId: envelope.collaborationId,
    kind: envelope.kind,
    name: envelope.title,
    status: 'active',
    purpose: envelope.purpose,
    createdBy: owner
      ? principalView(owner.principalType, owner.principalId)
      : principalView('service', 'keeco'),
    version: envelope.version,
    createdAt: envelope.createdAt,
    updatedAt: envelope.updatedAt
  };
}

function toCollaboratorView(participant: ParticipantPublic): Record<string, unknown> {
  return {
    collaborationId: participant.collaborationId,
    principal: principalView(participant.principalType, participant.principalId),
    // No profile store at this layer; the id is the honest display label.
    displayName: participant.principalId,
    role: participant.role,
    scope: participant.scope,
    scopeId: '',
    status: participant.status,
    addedBy: principalView('human', participant.addedBy),
    reason: participant.reason ?? '',
    joinedAt: participant.createdAt,
    ...(participant.status === 'removed' ? { leftAt: participant.updatedAt } : {})
  };
}

function toMessageView(message: MessagePublic): Record<string, unknown> {
  return {
    messageId: message.messageId,
    collaborationId: message.collaborationId,
    threadId: message.threadId,
    sequence: message.seq,
    author: principalView(message.authorType, message.authorId),
    type: message.type,
    content: message.content,
    replyToMessageId: message.replyTo ?? '',
    createdAt: message.createdAt,
    ...(message.withdrawnAt ? { withdrawnAt: message.withdrawnAt } : {})
  };
}

/** The record shape toLegacyRunView consumes (structural, package-free). */
interface LegacyRunRecord {
  id: string;
  collaborationId: string;
  status: string;
  attemptCount: number;
  maxAttempts: number;
  prompt: string;
  innerRunId: string | null;
  continuationRunId: string | null;
  branches: unknown;
  failure: { code: string; message: string } | null;
  waiting: unknown;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export function registerCollaborationLegacyRoutes(
  app: FastifyInstance,
  options: CollaborationLegacyRoutesOptions
): void {
  const { monitor, guard } = options;

  /** Resolve or require an upstream verified principal; absence always fails 401. */
  const principalOf = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<SessionPrincipal | null> => {
    const principal = guard ? await guard.require(request, reply) : request.sessionPrincipal;
    if (!principal) {
      if (!reply.sent)
        await flatError(reply, request, 401, 'AUTHENTICATION_REQUIRED', '需要登录。');
      return null;
    }
    request.sessionPrincipal = principal;
    return principal;
  };

  const requireCompat = (reply: FastifyReply): CollaborationCompat | null => {
    const compat = options.compat();
    if (!compat) {
      void flatError(
        reply,
        reply.request,
        503,
        'collaboration_surface_unavailable',
        '未配置数据库：历史记录读取需要会话存储。'
      );
    }
    return compat;
  };

  // These self/v1 routes use the per-route guard (the app-level gate
  // decorates /api/v1 prefixes only), so the tenant comes from the resolved
  // principal, never from a decorator this surface never sets.
  const tenantOf = (principal: SessionPrincipal | null): string =>
    principal?.user.tenantId ?? options.defaultTenantId ?? 'default';

  /** Resolve-or-404 through the one handle authority. */
  const resolveOr404 = async (
    request: FastifyRequest,
    reply: FastifyReply,
    compatibility: CollaborationCompat,
    principal: SessionPrincipal | null,
    collaborationId: string
  ): Promise<LegacyCollaborationHandle | null> => {
    const resolved = await compatibility.resolve(tenantOf(principal), collaborationId);
    if (!resolved) {
      await flatError(reply, request, 404, 'collaboration_not_found', 'no such collaboration');
      return null;
    }
    return resolved;
  };

  /**
   * Membership gate for collaboration-scoped reads (active members only).
   */
  const memberOrForbidden = async (
    request: FastifyRequest,
    reply: FastifyReply,
    compatibility: CollaborationCompat,
    principal: SessionPrincipal | null,
    resolved: LegacyCollaborationHandle
  ): Promise<boolean> => {
    if (!principal) return false;
    const member = await compatibility.membershipOf(resolved, 'human', principal.user.id);
    const envelope = compatibility.envelope(resolved);
    if (
      member?.status === 'active' &&
      envelope.tenantId === principal.user.tenantId &&
      envelope.workspaceId === (options.workspaceId ?? 'default')
    )
      return true;
    await flatError(reply, request, 403, 'forbidden', 'not a participant of this collaboration');
    return false;
  };

  const ownerViewOf = async (
    compatibility: CollaborationCompat,
    resolved: LegacyCollaborationHandle
  ): Promise<ParticipantPublic | null> => {
    const participants = await compatibility.participants(resolved);
    return (
      participants.find((p) => p.role === 'owner' && p.status !== 'removed') ??
      participants.find((p) => p.status !== 'removed') ??
      null
    );
  };

  /**
   * The legacy output-delta stream, rebuilt from the event log the compat
   * serves (readonly rows keep their output.delta events verbatim; translated
   * handles have none — the unified surface streams previews instead).
   */
  const outputDeltasOf = async (
    compatibility: CollaborationCompat,
    resolved: LegacyCollaborationHandle,
    runIds: readonly string[],
    readerId: string
  ): Promise<Map<string, Map<string, LegacyOutputDelta[]>>> => {
    const requested = new Set(runIds);
    const byRun = new Map<string, Map<string, LegacyOutputDelta[]>>();
    if (!requested.size) return byRun;
    let cursor = 0;
    for (;;) {
      const page = await compatibility.events(resolved, { after: cursor, limit: 500, readerId });
      if (!page.events.length) break;
      cursor = page.events.at(-1)!.seq;
      for (const event of page.events) {
        if (event.type !== 'output.delta') continue;
        const payload = event.payload;
        const runId = payload['runId'];
        const stepId = payload['stepId'];
        const kind = payload['channel'];
        const sequence = payload['sequence'];
        const turn = payload['turn'];
        const delta = payload['delta'];
        if (
          typeof runId !== 'string' ||
          !requested.has(runId) ||
          typeof stepId !== 'string' ||
          (kind !== 'answer' && kind !== 'reasoning' && kind !== 'message') ||
          typeof delta !== 'string' ||
          typeof sequence !== 'number' ||
          typeof turn !== 'number'
        )
          continue;
        const steps = byRun.get(runId) ?? new Map<string, LegacyOutputDelta[]>();
        byRun.set(runId, steps);
        const deltas = steps.get(stepId) ?? [];
        steps.set(stepId, deltas);
        deltas.push({
          sequence,
          kind,
          turn,
          text: delta,
          createdAt: event.occurredAt.toISOString()
        });
      }
      if (page.events.length < 500) break;
    }
    return byRun;
  };

  /** The run view through the shared pure projection. */
  const runViewOf = async (
    compatibility: CollaborationCompat,
    resolved: LegacyCollaborationHandle,
    run: LegacyRunRecord,
    deltas?: Map<string, LegacyOutputDelta[]>
  ): Promise<Record<string, unknown>> => {
    const [observation, outcome] = await Promise.all([
      resolved.disposition === 'readonly' && options.observations
        ? options.observations.runView(run.id)
        : Promise.resolve(null),
      run.status === 'succeeded' || run.status === 'partial'
        ? compatibility.answerOfRun(resolved, run.id)
        : Promise.resolve({ answer: '' })
    ]);
    return toLegacyRunView(
      run as Parameters<typeof toLegacyRunView>[0],
      observation as Parameters<typeof toLegacyRunView>[1],
      outcome.answer,
      deltas
    );
  };

  const runViewsOf = async (
    compatibility: CollaborationCompat,
    resolved: LegacyCollaborationHandle,
    readerId: string
  ): Promise<LegacyRunRecord[]> =>
    (await compatibility.canReadHistoricalSnapshot(resolved, readerId))
      ? compatibility.runRecords(resolved)
      : [];

  async function* visibleEntries(
    compat: CollaborationCompat,
    tenantId: string,
    options: Parameters<CollaborationCompat['list']>[1]
  ) {
    const pageLimit = options?.limit ?? MAX_LIST_LIMIT;
    let cursor = { ...options, limit: pageLimit };
    for (;;) {
      const page = await compat.list(tenantId, cursor);
      for (const entry of page) yield entry;
      if (page.length < pageLimit) return;
      const last = page.at(-1)!;
      cursor = {
        ...options,
        limit: pageLimit,
        afterUpdatedAt: new Date(last.envelope.updatedAt),
        afterId: last.handle
      };
    }
  }

  // GET /api/self/v1/collaborations?limit → ListResponse<CollaborationView>
  app.get('/api/self/v1/collaborations', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (!principal) return reply;
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const query = request.query as Record<string, string | undefined>;
    const limit = listLimit(text(query['limit']));
    if (limit === null)
      return flatError(reply, request, 400, 'invalid_query', 'limit must be 1–200');
    const entries = visibleEntries(compat, tenantOf(principal), {
      limit: MAX_LIST_LIMIT,
      workspaceId: options.workspaceId ?? 'default',
      ...(principal ? { memberId: principal.user.id } : {})
    });
    const data: Record<string, unknown>[] = [];
    for await (const entry of entries) {
      if (data.length >= limit) break;
      const resolved = await compat.resolve(tenantOf(principal), entry.handle);
      if (!resolved) continue;
      if (principal) {
        const member = await compat.membershipOf(resolved, 'human', principal.user.id);
        if (member?.status !== 'active') continue;
      }
      data.push(toCollaborationView(entry.envelope, await ownerViewOf(compat, resolved)));
    }
    return { data };
  });

  // GET /api/self/v1/collaboration?collaborationId → CollaborationView
  app.get('/api/self/v1/collaboration', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (!principal) return reply;
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const query = request.query as Record<string, string | undefined>;
    const collaborationId = text(query['collaborationId']);
    if (!collaborationId)
      return flatError(reply, request, 400, 'invalid_query', 'collaborationId is required');
    const resolved = await resolveOr404(request, reply, compat, principal, collaborationId);
    if (!resolved) return reply;
    if (!(await memberOrForbidden(request, reply, compat, principal, resolved))) return reply;
    return toCollaborationView(compat.envelope(resolved), await ownerViewOf(compat, resolved));
  });

  /**
   * POST /api/self/v1/collaborations/rename → { collaboration, event }
   * (legacy CAS contract). Translated handles rename the SESSION through the
   * same revision CAS the unified surface uses — expectedVersion maps onto
   * the session revision. Readonly handles refuse: historical rows never gain
   * writes (their titles are preserved exactly as the aggregate left them).
   */
  app.post('/api/self/v1/collaborations/rename', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (!principal) return reply;
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const body = (request.body ?? {}) as Record<string, unknown>;
    const collaborationId = text(body['collaborationId']);
    const name = text(body['name']);
    const expectedVersionRaw = body['expectedVersion'];
    const expectedVersion =
      typeof expectedVersionRaw === 'number' &&
      Number.isInteger(expectedVersionRaw) &&
      expectedVersionRaw >= 0
        ? expectedVersionRaw
        : null;
    if (!collaborationId || !name || expectedVersion === null)
      return flatError(
        reply,
        request,
        400,
        'invalid_rename',
        'collaborationId, name and a non-negative integer expectedVersion are required'
      );
    const resolved = await resolveOr404(request, reply, compat, principal, collaborationId);
    if (!resolved) return reply;
    if (!(await memberOrForbidden(request, reply, compat, principal, resolved))) return reply;
    const actorId = principal?.user.id ?? 'keeco';
    if (principal) {
      const member = await compat.membershipOf(resolved, 'human', principal.user.id);
      if (member && member.role !== 'owner')
        return flatError(
          reply,
          request,
          403,
          'forbidden',
          'only the collaboration owner may rename'
        );
    }
    const renamed = await compat.rename(resolved, { title: name, expectedVersion });
    if (renamed.outcome === 'retired')
      return flatError(
        reply,
        request,
        410,
        'collaboration_retired',
        '此历史会话的标题已冻结，请在会话页面重命名。'
      );
    if (renamed.outcome === 'version-mismatch')
      return flatError(
        reply,
        request,
        409,
        'version_conflict',
        'collaboration changed since expectedVersion; refetch and retry'
      );
    const after = await compat.resolve(tenantOf(principal), collaborationId);
    const owner = after ? await ownerViewOf(compat, after) : null;
    // The legacy response embeds a rename event; the unified rename is a CAS
    // row update with no event row, so the envelope is synthesized from the
    // durable rename facts (display-only; residual fidelity note).
    return {
      collaboration: toCollaborationView(renamed.envelope, owner),
      event: {
        eventId: `${collaborationId}:rename`,
        collaborationId,
        sequence: 0,
        type: 'collaboration.renamed',
        actor: principalView('human', actorId),
        payload: { title: name },
        occurredAt: new Date().toISOString()
      }
    };
  });

  // GET /api/self/v1/collaborators?collaborationId → ListResponse<CollaboratorView>
  app.get('/api/self/v1/collaborators', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (!principal) return reply;
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const query = request.query as Record<string, string | undefined>;
    const collaborationId = text(query['collaborationId']);
    if (!collaborationId)
      return flatError(reply, request, 400, 'invalid_query', 'collaborationId is required');
    const resolved = await resolveOr404(request, reply, compat, principal, collaborationId);
    if (!resolved) return reply;
    if (!(await memberOrForbidden(request, reply, compat, principal, resolved))) return reply;
    const participants = await compat.participants(resolved);
    return { data: participants.map(toCollaboratorView) };
  });

  // POST /api/self/v1/collaborators → add a collaborator (legacy wire shape)
  app.post('/api/self/v1/collaborators', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (!principal) return reply;
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const body = (request.body ?? {}) as Record<string, string | undefined>;
    const collaborationId = text(body['collaborationId']);
    const principalType = text(body['principalType']);
    const principalId = text(body['principalId']);
    const role = text(body['role']);
    if (!collaborationId || !principalId)
      return flatError(
        reply,
        request,
        400,
        'invalid_request',
        'collaborationId and principalId are required'
      );
    const resolved = await resolveOr404(request, reply, compat, principal, collaborationId);
    if (!resolved) return reply;
    // Manager gate: the legacy participant.add permission over the mapped role.
    if (principal) {
      const member = await compat.membershipOf(resolved, 'human', principal.user.id);
      const envelope = compat.envelope(resolved);
      if (!(
        member &&
        (member.role === 'owner' || member.role === 'coordinator') &&
        envelope.tenantId === principal.user.tenantId
      ))
        return flatError(reply, request, 403, 'forbidden', 'not allowed to manage collaborators');
    }
    const added = await compat.addParticipant(resolved, {
      actorId: principal?.user.id,
      principalType: principalType === 'agent' ? 'agent' : 'human',
      principalId,
      role: (['owner', 'coordinator', 'contributor', 'reviewer', 'observer'].includes(role)
        ? role
        : 'contributor') as 'owner' | 'coordinator' | 'contributor' | 'reviewer' | 'observer'
    });
    if (added.outcome === 'retired')
      return flatError(
        reply,
        request,
        410,
        'collaboration_retired',
        '此历史会话的参与者名单已冻结。'
      );
    if (added.outcome === 'refused')
      return flatError(reply, request, 403, 'participant_refused', added.code);
    const participants = await compat.participants(resolved);
    const participant = participants.find(
      (candidate) =>
        candidate.principalId === principalId &&
        candidate.principalType === (principalType === 'agent' ? 'agent' : 'human')
    );
    if (!participant)
      return flatError(
        reply,
        request,
        404,
        'participant_not_found',
        'add converged but roster lacks the row'
      );
    return reply.code(added.outcome === 'added' ? 201 : 200).send({
      collaborator: toCollaboratorView(participant)
    });
  });

  // POST /api/self/v1/collaborators/join → return an existing invitation;
  // knowledge of a collaboration ID must not create a new membership.
  app.post('/api/self/v1/collaborators/join', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (!principal) return reply;
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const body = (request.body ?? {}) as Record<string, string | undefined>;
    const collaborationId = text(body['collaborationId']);
    if (!collaborationId)
      return flatError(reply, request, 400, 'invalid_request', 'collaborationId is required');
    const resolved = await resolveOr404(request, reply, compat, principal, collaborationId);
    if (!resolved) return reply;
    if (principal) {
      const envelope = compat.envelope(resolved);
      const member = await compat.membershipOf(resolved, 'human', principal.user.id);
      if (
        envelope.tenantId !== principal.user.tenantId ||
        envelope.workspaceId !== (options.workspaceId ?? 'default') ||
        !member
      )
        return flatError(reply, request, 403, 'forbidden', 'no invitation to this collaboration');
      const participants = await compat.participants(resolved);
      const participant = participants.find(
        (candidate) =>
          candidate.principalType === 'human' && candidate.principalId === principal.user.id
      );
      if (!participant)
        return flatError(reply, request, 403, 'forbidden', 'no invitation to this collaboration');
      return reply.code(200).send({ collaborator: toCollaboratorView(participant) });
    }
    // Trusted-local join previously minted an empty-principal membership —
    // retired with the aggregate: a membership without a principal is not a
    // fact the unified surface can hold.
    return flatError(
      reply,
      request,
      400,
      'invalid_request',
      'join requires an authenticated principal'
    );
  });

  // POST /api/self/v1/collaborators/remove → mark a collaborator removed
  app.post('/api/self/v1/collaborators/remove', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (!principal) return reply;
    const compat = requireCompat(reply);
    if (!compat) return reply;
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
    const resolved = await resolveOr404(request, reply, compat, principal, collaborationId);
    if (!resolved) return reply;
    if (principal) {
      const member = await compat.membershipOf(resolved, 'human', principal.user.id);
      if (!(member && (member.role === 'owner' || member.role === 'coordinator')))
        return flatError(reply, request, 403, 'forbidden', 'not allowed to manage collaborators');
    }
    const removed = await compat.removeParticipant(resolved, {
      actorId: principal?.user.id,
      principalType: principalType === 'agent' ? 'agent' : 'human',
      principalId
    });
    if (removed.outcome === 'refused')
      return flatError(reply, request, 403, removed.code, 'not allowed to manage collaborators');
    if (removed.outcome === 'retired')
      return flatError(
        reply,
        request,
        410,
        'collaboration_retired',
        '此历史会话的参与者名单已冻结。'
      );
    if (removed.outcome === 'member_not_found')
      return flatError(reply, request, 404, 'participant_not_found', 'no such active participant');
    if (removed.outcome === 'last_owner')
      return flatError(reply, request, 409, 'last_owner', 'cannot remove the last owner');
    const participants = await compat.participants(resolved);
    const participant = participants.find(
      (candidate) =>
        candidate.principalId === principalId &&
        candidate.principalType === (principalType === 'agent' ? 'agent' : 'human')
    );
    if (!participant)
      return flatError(
        reply,
        request,
        404,
        'participant_not_found',
        'remove converged but roster lacks the row'
      );
    return reply.send({ collaborator: toCollaboratorView(participant) });
  });

  // GET /api/self/v1/collaboration-threads?collaborationId → main thread view
  app.get('/api/self/v1/collaboration-threads', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (!principal) return reply;
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const query = request.query as Record<string, string | undefined>;
    const collaborationId = text(query['collaborationId']);
    if (!collaborationId)
      return flatError(reply, request, 400, 'invalid_query', 'collaborationId is required');
    const resolved = await resolveOr404(request, reply, compat, principal, collaborationId);
    if (!resolved) return reply;
    if (!(await memberOrForbidden(request, reply, compat, principal, resolved))) return reply;
    // Threads were never a KeeCo entity — the main thread synthesizes from
    // the envelope exactly as the legacy create response embedded it.
    const envelope = compat.envelope(resolved);
    const owner = await ownerViewOf(compat, resolved);
    return {
      data: [
        {
          threadId: MAIN_THREAD_ID,
          collaborationId,
          type: 'main',
          title: envelope.title,
          status: 'active',
          createdBy: owner
            ? principalView(owner.principalType, owner.principalId)
            : principalView('service', 'keeco'),
          version: 1,
          createdAt: envelope.createdAt,
          updatedAt: envelope.updatedAt
        }
      ]
    };
  });

  // GET /api/self/v1/collaboration-messages?collaborationId&threadId&afterSequence
  app.get('/api/self/v1/collaboration-messages', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (!principal) return reply;
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const query = request.query as Record<string, string | undefined>;
    const collaborationId = text(query['collaborationId']);
    const threadId = text(query['threadId']) || MAIN_THREAD_ID;
    const afterSequence = cursorSeq(text(query['afterSequence']));
    if (!collaborationId)
      return flatError(reply, request, 400, 'invalid_query', 'collaborationId is required');
    if (afterSequence === null)
      return flatError(reply, request, 400, 'invalid_query', 'afterSequence must be numeric');
    const resolved = await resolveOr404(request, reply, compat, principal, collaborationId);
    if (!resolved) return reply;
    if (!(await memberOrForbidden(request, reply, compat, principal, resolved))) return reply;
    const messages = await compat.messages(resolved, {
      readerId: principal?.user.id,
      limit: MAX_LIST_LIMIT,
      afterSeq: afterSequence
    });
    // The translated projection serves ONE virtual 'main' thread; readonly
    // rows keep their historical thread ids. The legacy default (:main)
    // matches neither spelling for readonly — keep the legacy filter.
    const data = messages
      .filter((message) => message.threadId === threadId)
      .map((message) => toMessageView(message));
    return { data };
  });

  // GET /api/self/v1/collaboration-events?collaborationId&afterSequence
  app.get('/api/self/v1/collaboration-events', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (!principal) return reply;
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const query = request.query as Record<string, string | undefined>;
    const collaborationId = text(query['collaborationId']);
    const afterSequence = cursorSeq(text(query['afterSequence']));
    if (!collaborationId)
      return flatError(reply, request, 400, 'invalid_query', 'collaborationId is required');
    if (afterSequence === null)
      return flatError(reply, request, 400, 'invalid_query', 'afterSequence must be numeric');
    const resolved = await resolveOr404(request, reply, compat, principal, collaborationId);
    if (!resolved) return reply;
    if (!(await memberOrForbidden(request, reply, compat, principal, resolved))) return reply;
    const page = await compat.events(resolved, {
      readerId: principal?.user.id,
      after: afterSequence,
      limit: MAX_LIST_LIMIT
    });
    return {
      data: page.events.map((event) => ({
        eventId: `${event.collaborationId}:${event.seq}`,
        collaborationId: event.collaborationId,
        sequence: event.seq,
        type: event.type,
        actor: principalView(event.actor.type, event.actor.id),
        payload: event.payload,
        occurredAt: event.occurredAt.toISOString()
      }))
    };
  });

  // GET /api/self/v1/collaboration-runs?limit → ListResponse<CollaborationSummaryView>
  app.get('/api/self/v1/collaboration-runs', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (!principal) return reply;
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const query = request.query as Record<string, string | undefined>;
    const limit = listLimit(text(query['limit']), 20);
    if (limit === null)
      return flatError(reply, request, 400, 'invalid_query', 'limit must be 1–200');
    const agentId = text(query['agentId']);
    const afterUpdatedAt = text(query['afterUpdatedAt']);
    const afterId = text(query['afterId']);
    const entries = visibleEntries(compat, tenantOf(principal), {
      limit: MAX_LIST_LIMIT,
      workspaceId: options.workspaceId ?? 'default',
      ...(principal ? { memberId: principal.user.id } : {}),
      ...(afterUpdatedAt && afterId ? { afterUpdatedAt: new Date(afterUpdatedAt), afterId } : {})
    });
    const data: Record<string, unknown>[] = [];
    for await (const entry of entries) {
      if (data.length >= limit) break;
      const resolved = await compat.resolve(tenantOf(principal), entry.handle);
      if (!resolved) continue;
      if (principal) {
        const member = await compat.membershipOf(resolved, 'human', principal.user.id);
        if (member?.status !== 'active') continue;
      }
      const runs = await runViewsOf(compat, resolved, principal.user.id);
      const latest = runs.at(-1);
      // The summary is a runs projection: handles without any run are outside
      // this endpoint's contract (translated sessions run through the ledger,
      // so they appear once their first input mints a run).
      if (!latest) continue;
      if (
        agentId &&
        !(
          Array.isArray(latest.branches) &&
          (latest.branches as { agentId?: unknown }[]).some((branch) => branch.agentId === agentId)
        )
      )
        continue;
      const view = await runViewOf(compat, resolved, latest);
      data.push({
        collaborationId: entry.handle,
        mainThreadId: MAIN_THREAD_ID,
        purpose: entry.envelope.purpose,
        triggerKind: 'interactive',
        triggerId: '',
        executionMode: 'interactive',
        title: entry.envelope.title,
        message: latest.prompt,
        goal: view['goal'],
        status: latest.status,
        latestRunId: latest.id,
        createdAt: entry.envelope.createdAt,
        updatedAt: entry.envelope.updatedAt
      });
    }
    return { data };
  });

  // GET /api/self/v1/collaboration-state?collaborationId(&before…&limit)
  app.get('/api/self/v1/collaboration-state', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (!principal) return reply;
    const compat = requireCompat(reply);
    if (!compat) return reply;
    const query = request.query as Record<string, string | undefined>;
    const collaborationId = text(query['collaborationId']);
    if (!collaborationId)
      return flatError(reply, request, 400, 'invalid_query', 'collaborationId is required');
    const limit = listLimit(text(query['limit']), 20);
    if (limit === null)
      return flatError(reply, request, 400, 'invalid_query', 'limit must be 1–200');
    const beforeCreatedAt = text(query['beforeCreatedAt']);
    const beforeRunId = text(query['beforeRunId']);
    const resolved = await resolveOr404(request, reply, compat, principal, collaborationId);
    if (!resolved) return reply;
    if (!(await memberOrForbidden(request, reply, compat, principal, resolved))) return reply;
    let runs = await runViewsOf(compat, resolved, principal.user.id);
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
    const deltas = await outputDeltasOf(
      compat,
      resolved,
      page.map((run) => run.id),
      principal.user.id
    );
    const projectedRuns = [];
    for (const run of page)
      projectedRuns.push({
        ...(await runViewOf(compat, resolved, run, deltas.get(run.id))),
        message: run.prompt
      });
    const envelope = compat.envelope(resolved);
    return {
      collaborationId,
      title: envelope.title,
      mainThreadId: MAIN_THREAD_ID,
      purpose: envelope.purpose,
      triggerKind: 'interactive',
      triggerId: '',
      executionMode: 'interactive',
      runs: projectedRuns,
      hasMoreRuns: runs.length > page.length,
      ...(last
        ? { nextRunCursor: { createdAt: last.createdAt.toISOString(), runId: last.id } }
        : {}),
      createdAt: envelope.createdAt,
      updatedAt: envelope.updatedAt
    };
  });

  // GET /api/self/v1/collaboration-run?collaborationId&runId → CollaborationRunView
  app.get('/api/self/v1/collaboration-run', async (request, reply) => {
    const principal = await principalOf(request, reply);
    if (!principal) return reply;
    const compat = requireCompat(reply);
    if (!compat) return reply;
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
    const resolved = await resolveOr404(request, reply, compat, principal, collaborationId);
    if (!resolved) return reply;
    if (!(await memberOrForbidden(request, reply, compat, principal, resolved))) return reply;
    const runs = await runViewsOf(compat, resolved, principal.user.id);
    const run = runs.find((candidate) => candidate.id === runId);
    if (!run)
      return flatError(reply, request, 404, 'run_not_found', 'no such run in this collaboration');
    monitor.record({
      layer: 'L5',
      level: 'info',
      component: 'api',
      name: 'collaboration.legacy.run_read',
      message: `Legacy collaboration run read model served (${collaborationId})`
    });
    const deltas = await outputDeltasOf(compat, resolved, [run.id], principal.user.id);
    return runViewOf(compat, resolved, run, deltas.get(run.id));
  });
}

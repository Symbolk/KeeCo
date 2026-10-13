/**
 * Matter (协作事项) REST surface (P16 batch 6/7a), ported from the legacy Go
 * `orchestration/transport/http/matter.go` + `matter_workspace.go` +
 * `matter_workspace_projection.go` and the router mounts under the
 * authenticated self group:
 * - `GET  /api/self/v1/matters`                          — paged board list (?limit&relationship&state&keyword&cursor)
 * - `POST /api/self/v1/matters`                          — create (201)
 * - `POST /api/self/v1/matters/capture`                  — idempotent capture from a collaboration
 * - `POST /api/self/v1/matter/collaboration`             — open/prepare the working conversation
 * - `GET  /api/self/v1/matter`                           — summary detail (?matterId=)
 * - `POST /api/self/v1/matter/update`                    — owner CAS update
 * - `POST /api/self/v1/matter/complete`                  — completion gate (owner)
 * - `GET  /api/self/v1/matter-stats`                     — board totals
 * - `POST /api/self/v1/matter-workspace/update`          — workspace classification CAS
 * - `GET  /api/self/v1/matter-documents`                 — verified artifacts projection (empty until the run authority lands)
 * - `GET  /api/self/v1/matter-memory`                    — memory snapshot (?matterId=)
 * - `POST /api/self/v1/matter-memory/update`             — memory CAS update
 * - `GET  /api/self/v1/matter-events`                    — event journal (?matterId&after&limit)
 * - `GET  /api/self/v1/matter-members`                   — member list (?matterId=)
 * - `POST /api/self/v1/matter-members`                   — add member (201)
 * - `POST /api/self/v1/matter-members/remove`            — remove member
 * - `GET  /api/self/v1/collaboration-matter-context`     — linked matters of one collaboration
 * - `POST /api/self/v1/collaboration-matter-bindings`    — bind (201)
 * - `POST /api/self/v1/collaboration-matter-bindings/remove` — unbind
 * - `GET  /api/self/v1/matter-facts`                     — structured state (?matterId&effective=)
 * - `POST /api/self/v1/matter-facts`                     — record one proposal/decision
 * - `POST /api/self/v1/matter-facts/evidence`            — atomic evidence observation + impact fold
 * Wire shapes match the legacy DTOs consumed by mattersApi in
 * src/client/shared/api. All routes are session-scoped; matter membership and
 * ownership are enforced inside the repository SQL, as in the legacy system.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  MatterError,
  type CollaborationMatterBinding,
  type Matter,
  type MatterActor,
  type MatterEvent,
  type MatterFact,
  type MatterMemberRecord,
  type MatterMemoryView,
  type MatterPriority,
  type MatterService,
  type MatterStage,
  type MatterStats,
  type MatterSummary,
  type MatterWorkspaceFields
} from './retired-matter/index.js';

export interface MatterRouteOptions {
  service: MatterService;
  resolveActor: (request: FastifyRequest) => MatterActor;
}

const MAX_REQUEST_BYTES = 1 << 20; // legacy collaborationMaxRequestBodyBytes

const ERROR_STATUS: Record<string, number> = {
  matter_invalid: 400,
  constraint_violation: 400,
  resource_not_found: 404,
  matter_memory_edit_forbidden: 403,
  matter_collaboration_entry_unavailable: 403,
  matter_conflict: 409,
  resource_conflict: 409,
  reference_conflict: 409,
  matter_completion_blocked: 409,
  matter_capture_request_conflict: 409,
  matter_collaboration_entry_busy: 409,
  matter_unavailable: 503,
  transaction_retry_required: 503,
  query_canceled: 503,
  database_error: 500
};

function fail(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  code: string,
  message: string
): FastifyReply {
  return reply.code(status).send({ error: { code, message, requestId: request.id } });
}

function sendError(error: unknown, request: FastifyRequest, reply: FastifyReply): void {
  if (error instanceof MatterError) {
    fail(reply, request, ERROR_STATUS[error.code] ?? 500, error.code, error.message);
    return;
  }
  fail(reply, request, 503, 'matter_unavailable', 'Matter service is unavailable.');
}

async function readBody(request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  if (Number(request.headers['content-length'] ?? 0) > MAX_REQUEST_BYTES) {
    await fail(reply, request, 400, 'matter_invalid', 'Invalid Matter request.');
    return undefined;
  }
  return request.body;
}

/** Legacy queryInt64: non-negative integer with fallback; junk is invalid. */
function queryInt(request: FastifyRequest, key: string, fallback: number): number {
  const raw = (request.query as Record<string, string | undefined>)[key];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0)
    throw new MatterError('matter_invalid', 'Invalid Matter request.');
  return value;
}

// ---------------------------------------------------------------------------
// DTOs (legacy matterDTO / matterSummaryDTO / matterMemberDTO / ...)
// ---------------------------------------------------------------------------

function principalWire(item: { type: string; id: string }): Record<string, unknown> {
  return { type: item.type, id: item.id };
}

/** Legacy matterDTO. */
function matterWire(item: Matter): Record<string, unknown> {
  return {
    matterId: item.id,
    kind: item.kind,
    title: item.title,
    description: item.description,
    factRevision: item.factRevision,
    accountableOwner: principalWire(item.accountableOwner),
    businessObjectRefs: [...item.businessObjectRefs],
    policyRefs: [...item.policyRefs],
    closurePolicyRef: item.closurePolicyRef,
    state: item.state,
    rowVersion: item.rowVersion,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString()
  };
}

/** Legacy matterWorkspaceDTO. */
function workspaceWire(fields: MatterWorkspaceFields): Record<string, unknown> {
  return {
    priority: fields.priority || 'normal',
    external: fields.external,
    tags: fields.tags ?? [],
    dueAt: fields.dueAt ? fields.dueAt.toISOString() : null,
    stages: fields.stages.map((stage) => ({
      key: stage.key,
      label: stage.label,
      state: stage.state
    })),
    stageKey: fields.stageKey
  };
}

/** Legacy matterAggregatesDTO. */
function aggregatesWire(aggregates: MatterSummary['aggregates']): Record<string, unknown> {
  const view: Record<string, unknown> = {
    discussionCount: aggregates.discussionCount,
    openTodoCount: aggregates.openTodoCount,
    pendingDecisionCount: aggregates.pendingDecisionCount,
    memberCount: aggregates.memberCount,
    members: aggregates.members.map((member) => ({
      id: member.id,
      displayName: member.displayName,
      role: member.role
    }))
  };
  if (aggregates.latestProgress) {
    view['latestProgress'] = {
      type: aggregates.latestProgress.type,
      actorName: aggregates.latestProgress.actorName,
      summary: aggregates.latestProgress.summary,
      at: aggregates.latestProgress.at.toISOString()
    };
  }
  return view;
}

/** Legacy matterSummaryDTO. */
function summaryWire(item: MatterSummary): Record<string, unknown> {
  return {
    ...matterWire(item.matter),
    ownerDisplayName: item.ownerDisplayName,
    workspace: workspaceWire(item.workspace),
    aggregates: aggregatesWire(item.aggregates)
  };
}

/** Legacy matterMemberDTO. */
function memberWire(item: MatterMemberRecord): Record<string, unknown> {
  return {
    matterId: item.matterId,
    principal: principalWire(item.principal),
    role: item.role,
    status: item.status,
    addedBy: principalWire(item.addedBy),
    joinedAt: item.joinedAt.toISOString(),
    leftAt: item.leftAt ? item.leftAt.toISOString() : null,
    rowVersion: item.rowVersion
  };
}

/** Legacy collaborationMatterBindingDTO. */
function bindingWire(item: CollaborationMatterBinding): Record<string, unknown> {
  return {
    bindingId: item.id,
    collaborationId: item.collaborationId,
    matterId: item.matterId,
    createdBy: principalWire(item.createdBy),
    createdAt: item.createdAt.toISOString()
  };
}

/** Legacy matterMemoryDTO. */
function memoryWire(view: MatterMemoryView): Record<string, unknown> {
  return {
    matterId: view.memory.matterId,
    text: view.memory.text,
    revision: view.memory.revision,
    updatedBy: view.memory.updatedBy,
    updatedAt: view.memory.updatedAt.toISOString(),
    canEdit: view.canEdit
  };
}

/** Legacy ListMatterEvents element (case.* types surface as matter.*). */
function eventWire(event: MatterEvent): Record<string, unknown> {
  let payload: unknown;
  try {
    payload = JSON.parse(event.payload);
  } catch {
    payload = {};
  }
  const kind = event.type.startsWith('case.') ? `matter.${event.type.slice(5)}` : event.type;
  return {
    eventId: event.id,
    matterId: event.matterId,
    type: kind,
    sequence: event.sequence,
    actor: principalWire(event.actor),
    payload,
    occurredAt: event.createdAt.toISOString()
  };
}

/** Legacy stats map. */
function statsWire(stats: MatterStats): Record<string, unknown> {
  return {
    needsAction: stats.needsAction,
    inProgress: stats.inProgress,
    waiting: stats.waiting,
    completedRecent: stats.completedRecent
  };
}

/** Legacy matterFactDTO: an empty json.RawMessage value marshals as null. */
function factWire(fact: MatterFact): Record<string, unknown> {
  return {
    factId: fact.id,
    matterId: fact.matterId,
    kind: fact.kind,
    key: fact.key,
    value: fact.value === undefined ? null : fact.value,
    summary: fact.summary,
    sourceRef: fact.sourceRef,
    occurredAt: fact.occurredAt.toISOString(),
    recordedAt: fact.recordedAt.toISOString(),
    revision: fact.revision,
    validity: fact.validity,
    supersedes: fact.supersedes,
    recordedById: fact.recordedBy.id
  };
}

/** Legacy *time.Time body field: an invalid timestamp is a 400, as in Go. */
function optionalTime(value: string | undefined): Date | null {
  if (value === undefined || value === '') return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new MatterError('matter_invalid', 'Invalid Matter request.');
  }
  return parsed;
}

export function registerMatterRoutes(app: FastifyInstance, options: MatterRouteOptions): void {
  const service = options.service;
  const actorOf = (request: FastifyRequest): MatterActor => options.resolveActor(request);

  app.get('/api/self/v1/matters', async (request, reply) => {
    try {
      const query = request.query as Record<string, string | undefined>;
      const page = await service.query(actorOf(request), {
        limit: queryInt(request, 'limit', 50),
        relationship: query['relationship'] ?? '',
        state: (query['state'] ?? '') as '' | Matter['state'],
        keyword: query['keyword'] ?? '',
        cursor: query['cursor'] ?? ''
      });
      return reply.send({ data: page.items.map(summaryWire), nextCursor: page.nextCursor });
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.post('/api/self/v1/matters', async (request, reply) => {
    const body = (await readBody(request, reply)) as
      | {
          kind?: string;
          title?: string;
          description?: string;
          businessObjectRefs?: string[];
          policyRefs?: string[];
          closurePolicyRef?: string;
          state?: 'draft' | 'active';
        }
      | undefined;
    if (body === undefined) return reply;
    try {
      const item = await service.create(actorOf(request), {
        kind: body.kind ?? '',
        title: body.title ?? '',
        description: body.description ?? '',
        businessObjectRefs: body.businessObjectRefs ?? [],
        policyRefs: body.policyRefs ?? [],
        closurePolicyRef: body.closurePolicyRef ?? '',
        state: body.state ?? ''
      });
      return reply.code(201).send(matterWire(item));
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.post('/api/self/v1/matters/capture', async (request, reply) => {
    const body = (await readBody(request, reply)) as
      | {
          requestKey?: string;
          collaborationId?: string;
          sourceRunId?: string;
          sourceMatter?: { matterId: string; rowVersion: number; factRevision: number };
          title?: string;
          description?: string;
          memory?: string;
          goal?: { goalId: string; runId: string; checkpointVersion: number };
        }
      | undefined;
    if (body === undefined) return reply;
    try {
      const result = await service.capture(actorOf(request), {
        requestKey: body.requestKey ?? '',
        collaborationId: body.collaborationId ?? '',
        sourceRunId: body.sourceRunId ?? '',
        sourceMatter: body.sourceMatter ?? null,
        title: body.title ?? '',
        description: body.description ?? '',
        memory: body.memory ?? '',
        goal: body.goal ?? null
      });
      return reply.send({ matter: matterWire(result.matter), goalOutcome: result.goalOutcome });
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.post('/api/self/v1/matter/collaboration', async (request, reply) => {
    const body = (await readBody(request, reply)) as { matterId?: string } | undefined;
    if (body === undefined) return reply;
    try {
      const entry = await service.openCollaboration(actorOf(request), body.matterId ?? '');
      return reply.send({
        collaborationId: entry.collaborationId,
        matter: matterWire(entry.matter),
        created: entry.created
      });
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.get('/api/self/v1/matter', async (request, reply) => {
    try {
      const query = request.query as Record<string, string | undefined>;
      const item = await service.getSummary(actorOf(request), query['matterId'] ?? '');
      return reply.send(summaryWire(item));
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.post('/api/self/v1/matter/update', async (request, reply) => {
    const body = (await readBody(request, reply)) as
      | {
          matterId?: string;
          expectedRowVersion?: number;
          kind?: string;
          title?: string;
          description?: string;
          businessObjectRefs?: string[];
          policyRefs?: string[];
          closurePolicyRef?: string;
          state?: Matter['state'];
        }
      | undefined;
    if (body === undefined) return reply;
    try {
      const item = await service.update(actorOf(request), {
        matterId: body.matterId ?? '',
        expectedRowVersion: body.expectedRowVersion ?? 0,
        ...(body.kind !== undefined ? { kind: body.kind } : {}),
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.businessObjectRefs !== undefined
          ? { businessObjectRefs: body.businessObjectRefs }
          : {}),
        ...(body.policyRefs !== undefined ? { policyRefs: body.policyRefs } : {}),
        ...(body.closurePolicyRef !== undefined ? { closurePolicyRef: body.closurePolicyRef } : {}),
        ...(body.state !== undefined ? { state: body.state } : {})
      });
      return reply.send(matterWire(item));
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  // The update route speaks POST only (`apiUpdate` in endpoints.ts). The GET
  // literal only appears inside the client-side design-demo mock
  // (installDesignSuite.ts) — a GET here is a method mismatch, not a missing
  // dependency.
  app.get('/api/self/v1/matter/update', async (_request, reply) => {
    return reply.code(405).send({
      error: {
        code: 'method_not_allowed',
        message: 'POST /api/self/v1/matter/update.'
      }
    });
  });

  app.post('/api/self/v1/matter/complete', async (request, reply) => {
    const body = (await readBody(request, reply)) as
      | {
          matterId?: string;
          expectedRowVersion?: number;
          summary?: string;
          evidenceRefs?: string[];
        }
      | undefined;
    if (body === undefined) return reply;
    try {
      const item = await service.complete(actorOf(request), {
        matterId: body.matterId ?? '',
        expectedRowVersion: body.expectedRowVersion ?? 0,
        summary: body.summary ?? '',
        evidenceRefs: body.evidenceRefs ?? []
      });
      return reply.send(matterWire(item));
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.get('/api/self/v1/matter-stats', async (request, reply) => {
    try {
      return reply.send(statsWire(await service.stats(actorOf(request))));
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.post('/api/self/v1/matter-workspace/update', async (request, reply) => {
    const body = (await readBody(request, reply)) as
      | {
          matterId?: string;
          expectedRowVersion?: number;
          priority?: MatterPriority;
          external?: boolean;
          tags?: string[];
          dueAt?: string;
          clearDueAt?: boolean;
          stages?: MatterStage[];
          stageKey?: string;
        }
      | undefined;
    if (body === undefined) return reply;
    try {
      const result = await service.updateWorkspace(actorOf(request), {
        matterId: body.matterId ?? '',
        expectedRowVersion: body.expectedRowVersion ?? 0,
        ...(body.priority !== undefined ? { priority: body.priority } : {}),
        ...(body.external !== undefined ? { external: body.external } : {}),
        ...(body.tags !== undefined ? { tags: body.tags } : {}),
        ...(body.dueAt !== undefined ? { dueAt: new Date(body.dueAt) } : {}),
        ...(body.clearDueAt !== undefined ? { clearDueAt: body.clearDueAt } : {}),
        ...(body.stages !== undefined ? { stages: body.stages } : {}),
        ...(body.stageKey !== undefined ? { stageKey: body.stageKey } : {})
      });
      return reply.send({
        matterId: body.matterId ?? '',
        rowVersion: result.rowVersion,
        workspace: workspaceWire(result.fields)
      });
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.get('/api/self/v1/matter-documents', async (request, reply) => {
    try {
      const query = request.query as Record<string, string | undefined>;
      // The verified-artifact reader belongs to the run authority; the
      // service returns an honest empty projection until it is bound.
      await service.documents(actorOf(request), query['matterId'] ?? '');
      return reply.send({ data: [], unavailable: [] });
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.get('/api/self/v1/matter-memory', async (request, reply) => {
    try {
      const query = request.query as Record<string, string | undefined>;
      return reply.send(
        memoryWire(await service.memory(actorOf(request), query['matterId'] ?? ''))
      );
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.post('/api/self/v1/matter-memory/update', async (request, reply) => {
    const body = (await readBody(request, reply)) as
      { matterId?: string; text?: string; expectedRevision?: number } | undefined;
    if (body === undefined) return reply;
    try {
      const view = await service.updateMemory(actorOf(request), {
        matterId: body.matterId ?? '',
        text: body.text ?? '',
        expectedRevision: body.expectedRevision ?? 0
      });
      return reply.send(memoryWire(view));
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.get('/api/self/v1/matter-events', async (request, reply) => {
    try {
      const query = request.query as Record<string, string | undefined>;
      const events = await service.events(
        actorOf(request),
        query['matterId'] ?? '',
        queryInt(request, 'after', 0),
        queryInt(request, 'limit', 100)
      );
      return reply.send({ data: events.map(eventWire) });
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.get('/api/self/v1/matter-members', async (request, reply) => {
    try {
      const query = request.query as Record<string, string | undefined>;
      const items = await service.members(actorOf(request), query['matterId'] ?? '');
      return reply.send({ data: items.map(memberWire) });
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.post('/api/self/v1/matter-members', async (request, reply) => {
    const body = (await readBody(request, reply)) as
      { matterId?: string; principalId?: string; role?: MatterMemberRecord['role'] } | undefined;
    if (body === undefined) return reply;
    try {
      const item = await service.addMember(actorOf(request), {
        matterId: body.matterId ?? '',
        principalId: body.principalId ?? '',
        role: body.role as MatterMemberRecord['role']
      });
      return reply.code(201).send(memberWire(item));
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.post('/api/self/v1/matter-members/remove', async (request, reply) => {
    const body = (await readBody(request, reply)) as
      { matterId?: string; principalId?: string } | undefined;
    if (body === undefined) return reply;
    try {
      const item = await service.removeMember(actorOf(request), {
        matterId: body.matterId ?? '',
        principalId: body.principalId ?? ''
      });
      return reply.send(memberWire(item));
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.get('/api/self/v1/collaboration-matter-context', async (request, reply) => {
    try {
      const query = request.query as Record<string, string | undefined>;
      const context = await service.collaborationContext(
        actorOf(request),
        query['collaborationId'] ?? ''
      );
      return reply.send({
        collaborationId: context.collaborationId,
        mode: context.mode,
        matters: context.matters.map((item) => ({
          matter: {
            ...matterWire(item.matter),
            workspace: workspaceWire(item.workspace),
            aggregates: aggregatesWire(item.aggregates),
            ownerDisplayName: item.ownerDisplayName
          },
          binding: bindingWire(item.binding),
          purposeReadiness: item.purposeReadiness
        }))
      });
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.post('/api/self/v1/collaboration-matter-bindings', async (request, reply) => {
    const body = (await readBody(request, reply)) as
      { collaborationId?: string; matterId?: string } | undefined;
    if (body === undefined) return reply;
    try {
      const binding = await service.bindCollaboration(actorOf(request), {
        collaborationId: body.collaborationId ?? '',
        matterId: body.matterId ?? ''
      });
      return reply.code(201).send(bindingWire(binding));
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.post('/api/self/v1/collaboration-matter-bindings/remove', async (request, reply) => {
    const body = (await readBody(request, reply)) as
      { collaborationId?: string; matterId?: string } | undefined;
    if (body === undefined) return reply;
    try {
      const binding = await service.unbindCollaboration(actorOf(request), {
        collaborationId: body.collaborationId ?? '',
        matterId: body.matterId ?? ''
      });
      return reply.send(bindingWire(binding));
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.get('/api/self/v1/matter-facts', async (request, reply) => {
    try {
      const query = request.query as Record<string, string | undefined>;
      const facts = await service.matterFacts(
        actorOf(request),
        query['matterId'] ?? '',
        query['effective'] === 'true'
      );
      return reply.send({ data: facts.map(factWire) });
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.post('/api/self/v1/matter-facts', async (request, reply) => {
    const body = (await readBody(request, reply)) as
      | {
          matterId?: string;
          kind?: MatterFact['kind'];
          key?: string;
          value?: unknown;
          summary?: string;
          sourceRef?: string;
          occurredAt?: string;
          confirm?: boolean;
          supersedes?: string;
        }
      | undefined;
    if (body === undefined) return reply;
    try {
      const facts = await service.recordMatterFact(actorOf(request), {
        matterId: body.matterId ?? '',
        kind: body.kind as MatterFact['kind'],
        key: body.key ?? '',
        value: body.value,
        summary: body.summary ?? '',
        sourceRef: body.sourceRef ?? '',
        occurredAt: optionalTime(body.occurredAt),
        confirm: body.confirm ?? false,
        supersedes: body.supersedes ?? ''
      });
      return reply.send({ data: facts.map(factWire) });
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.post('/api/self/v1/matter-facts/evidence', async (request, reply) => {
    const body = (await readBody(request, reply)) as
      | {
          eventId?: string;
          matterId?: string;
          sourceRef?: string;
          affectedKeys?: string[];
          occurredAt?: string;
        }
      | undefined;
    if (body === undefined) return reply;
    try {
      const facts = await service.observeMatterEvidence(actorOf(request), {
        eventId: body.eventId ?? '',
        matterId: body.matterId ?? '',
        sourceRef: body.sourceRef ?? '',
        affectedKeys: Array.isArray(body.affectedKeys) ? body.affectedKeys : [],
        occurredAt: optionalTime(body.occurredAt)
      });
      return reply.send({ data: facts.map(factWire) });
    } catch (error) {
      return sendError(error, request, reply);
    }
  });
}

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  CoreMemoryService,
  type PgCoreMemoryCollaborationStore,
  MemoryError,
  type CoreMemoryDocumentView,
  type CoreMemoryEntityType,
  type CoreMemorySection
} from '@keeco/memory';

/**
 * Core memory REST surface (P16 batch 2), ported from the legacy Go
 * `orchestration/transport/http/core_memory.go` + router mounts:
 * - `GET  /api/self/v1/core-memory`                — self snapshot (user+teams+tenant)
 * - `POST /api/self/v1/core-memory/update`         — self CAS update (text|private)
 * - `GET  /api/self/v1/collaboration-memory`       — collaboration snapshot (?collaborationId=)
 * - `POST /api/self/v1/collaboration-memory/update`— collaboration-scoped CAS update
 * Wire shapes match the legacy DTOs consumed by the existing frontend
 * (selfCoreMemoryApi / collaborationsApi.memory in src/client/shared/api).
 */

export interface CoreMemoryRouteOptions {
  service: CoreMemoryService;
  sessionMemory?: PgCoreMemoryCollaborationStore;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string };
}

const MAX_REQUEST_BYTES = 1 << 20; // legacy maxRequestBytes convention

const ERROR_STATUS: Record<string, number> = {
  core_memory_self_invalid: 400,
  core_memory_update_invalid: 400,
  core_memory_target_invalid: 400,
  core_memory_write_empty: 400,
  agent_memory_update_invalid: 400,
  collaboration_memory_update_invalid: 400,
  collaboration_memory_consolidation_invalid: 400,
  core_memory_self_not_found: 404,
  core_memory_not_found: 404,
  collaboration_not_found: 404,
  core_memory_edit_forbidden: 403,
  collaboration_membership_required: 403,
  core_memory_revision_conflict: 409,
  agent_memory_revision_conflict: 409,
  collaboration_memory_revision_conflict: 409,
  core_memory_already_initialized: 409,
  core_memory_invalid_document: 500,
  core_memory_invalid_guide: 500,
  core_memory_unavailable: 503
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
  if (error instanceof MemoryError) {
    fail(reply, request, ERROR_STATUS[error.code] ?? 500, error.code, error.message);
    return;
  }
  fail(reply, request, 503, 'core_memory_unavailable', 'Core memory is unavailable.');
}

/** Legacy coreMemoryDocumentDTO wire shape. */
function toDocumentWire(view: CoreMemoryDocumentView): Record<string, unknown> {
  const wire: Record<string, unknown> = {
    entityType: view.document.entityType,
    entityId: view.document.entityId,
    label: view.document.label,
    layer: view.layer,
    text: view.document.memory.text,
    revision: view.document.memory.revision,
    updatedAt: view.document.memory.updatedAt ?? '',
    canEditText: view.canEditText,
    canViewPrivate: view.canViewPrivate,
    canEditPrivate: view.canEditPrivate,
    privateAvailableToAgents: view.privateAvailableToAgents
  };
  if (view.canViewPrivate) wire['private'] = view.document.memory.private;
  return wire;
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asRevision(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0;
}

export function registerCoreMemoryRoutes(
  app: FastifyInstance,
  options: CoreMemoryRouteOptions
): void {
  const { service } = options;

  // GET /api/self/v1/core-memory → SelfCoreMemoryView
  app.get('/api/self/v1/core-memory', async (request, reply) => {
    if (!request.sessionPrincipal)
      return fail(reply, request, 401, 'authentication_required', '需要登录。');
    const actor = {
      tenantId: request.sessionPrincipal.user.tenantId,
      userId: request.sessionPrincipal.user.id
    };
    try {
      const snapshot = await service.selfMemory(actor);
      return reply.send({
        user: toDocumentWire(snapshot.user),
        teams: snapshot.teams.map(toDocumentWire),
        tenant: toDocumentWire(snapshot.tenant)
      });
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  // POST /api/self/v1/core-memory/update → SelfCoreMemoryUserView
  app.post(
    '/api/self/v1/core-memory/update',
    { bodyLimit: MAX_REQUEST_BYTES },
    async (request, reply) => {
      if (!request.sessionPrincipal)
        return fail(reply, request, 401, 'authentication_required', '需要登录。');
      const actor = {
        tenantId: request.sessionPrincipal.user.tenantId,
        userId: request.sessionPrincipal.user.id
      };
      const body = (request.body ?? {}) as Record<string, unknown>;
      try {
        const view = await service.updateSelfMemory({
          actor,
          section: asText(body['section']) as CoreMemorySection,
          text: asText(body['text']),
          expectedRevision: asRevision(body['expectedRevision'])
        });
        return reply.send(toDocumentWire(view));
      } catch (error) {
        return sendError(error, request, reply);
      }
    }
  );

  if (options.sessionMemory) {
    const memory = options.sessionMemory;
    app.get('/api/v1/sessions/:sessionId/memory', async (request, reply) => {
      if (!request.sessionPrincipal)
        return fail(reply, request, 401, 'authentication_required', '需要登录。');
      const actor = {
        tenantId: request.sessionPrincipal.user.tenantId,
        userId: request.sessionPrincipal.user.id
      };
      const { sessionId } = request.params as { sessionId: string };
      try {
        const document = await memory.getCollaborationMemory(actor, sessionId);
        return { sessionId: document.entityId, ...document.memory };
      } catch (error) {
        return sendError(error, request, reply);
      }
    });
    app.post(
      '/api/v1/sessions/:sessionId/memory',
      { bodyLimit: MAX_REQUEST_BYTES },
      async (request, reply) => {
        if (!request.sessionPrincipal)
          return fail(reply, request, 401, 'authentication_required', '需要登录。');
        const actor = {
          tenantId: request.sessionPrincipal.user.tenantId,
          userId: request.sessionPrincipal.user.id
        };
        const { sessionId } = request.params as { sessionId: string };
        const body = (request.body ?? {}) as Record<string, unknown>;
        if (
          typeof body['text'] !== 'string' ||
          !Number.isSafeInteger(body['expectedRevision']) ||
          Number(body['expectedRevision']) < 1
        )
          return fail(
            reply,
            request,
            400,
            'core_memory_update_invalid',
            'Text and a positive integer revision are required.'
          );
        try {
          const document = await memory.updateCollaborationMemory(actor, {
            tenantId: actor.tenantId,
            entityType: 'collaboration',
            entityId: sessionId,
            section: 'text',
            updatedBy: actor.userId,
            text: asText(body['text']),
            expectedRevision: asRevision(body['expectedRevision']),
            updatedAt: new Date()
          });
          return { sessionId: document.entityId, ...document.memory };
        } catch (error) {
          return sendError(error, request, reply);
        }
      }
    );
  }

  // GET /api/self/v1/collaboration-memory?collaborationId → CollaborationMemoryView
  app.get('/api/self/v1/collaboration-memory', async (request, reply) => {
    if (!request.sessionPrincipal)
      return fail(reply, request, 401, 'authentication_required', '需要登录。');
    const actor = {
      tenantId: request.sessionPrincipal.user.tenantId,
      userId: request.sessionPrincipal.user.id
    };
    const collaborationId = asText((request.query as Record<string, unknown>)['collaborationId']);
    try {
      const snapshot = await service.snapshot(actor, collaborationId);
      return reply.send({
        collaborationId: snapshot.collaborationId,
        documents: snapshot.documents.map(toDocumentWire),
        contributions: snapshot.contributions.map((contribution) => ({
          layer: contribution.layer,
          label: contribution.label,
          characters: contribution.characters,
          percent: contribution.percent
        })),
        privateMemoryAvailableToAgents: snapshot.privateMemoryAvailableToAgents
      });
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  // POST /api/self/v1/collaboration-memory/update → CollaborationMemoryDocumentView
  app.post(
    '/api/self/v1/collaboration-memory/update',
    { bodyLimit: MAX_REQUEST_BYTES },
    async (request, reply) => {
      if (!request.sessionPrincipal)
        return fail(reply, request, 401, 'authentication_required', '需要登录。');
      const actor = {
        tenantId: request.sessionPrincipal.user.tenantId,
        userId: request.sessionPrincipal.user.id
      };
      const body = (request.body ?? {}) as Record<string, unknown>;
      try {
        const view = await service.update({
          actor,
          collaborationId: asText(body['collaborationId']),
          entityType: asText(body['entityType']) as CoreMemoryEntityType,
          entityId: asText(body['entityId']),
          section: asText(body['section']) as CoreMemorySection,
          text: asText(body['text']),
          expectedRevision: asRevision(body['expectedRevision'])
        });
        return reply.send(toDocumentWire(view));
      } catch (error) {
        return sendError(error, request, reply);
      }
    }
  );
}

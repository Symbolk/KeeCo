import { cordisSessionItems, type CordisCatalogReader } from './cordis-plugin-views.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  MemoryWorkbenchError,
  MemoryWorkbenchService,
  type MemoryPushAttempt,
  type MemoryWorkbenchItem
} from '@keeco/memory-workbench';

/**
 * Memory workbench REST surface (P16 batch 5), ported from the legacy Go
 * `memoryworkbench/transport/http/handler.go`. User-scoped: every call acts
 * on the session principal's own items. The legacy requirePerm port is not
 * published yet (P01); membership in the session guard is the gate.
 *
 * - POST /api/v1/memory-workbench/items/list          — filter query
 * - GET  /api/v1/memory-workbench/items/detail?id=    — single item
 * - POST /api/v1/memory-workbench/import              — validated import
 * - POST /api/v1/memory-workbench/graph               — link graph
 * - POST /api/v1/memory-workbench/plugin/health       — plugin + adapter view
 * - POST /api/v1/memory-workbench/plugin/sessions/list
 * - POST /api/v1/memory-workbench/plugin/files/list
 * - POST /api/v1/memory-workbench/plugin/files/read
 * - POST /api/v1/memory-workbench/plugin/search
 * - POST /api/v1/memory-workbench/plugin/push
 */

export interface MemoryWorkbenchRouteOptions {
  cordis?: CordisCatalogReader;
  /** null = degraded: every endpoint answers 503 memory_workbench_storage_unavailable. */
  service: MemoryWorkbenchService | null;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string };
}

/** Legacy maxRequestBytes. */
const MAX_REQUEST_BYTES = 16 << 20;

const ERROR_STATUS: Record<string, number> = {
  memory_workbench_principal_required: 401,
  memory_workbench_invalid: 400,
  memory_workbench_item_not_found: 404,
  memory_workbench_conflict: 409,
  memory_workbench_storage_unavailable: 503,
  memory_workbench_plugin_unavailable: 503,
  memory_workbench_unavailable: 503
};

/** Legacy writeServiceError messages. */
const ERROR_MESSAGE: Record<string, string> = {
  memory_workbench_invalid: 'Memory workbench request is invalid.',
  memory_workbench_item_not_found: 'Memory item was not found.',
  memory_workbench_conflict:
    '同一记忆标识已有不同内容，或同步状态已变化。请核对后使用新的导入标识。',
  memory_workbench_storage_unavailable: '记忆存储暂不可用，请重试并核对保存状态。',
  memory_workbench_plugin_unavailable: 'Memory plugin is unavailable.',
  memory_workbench_unavailable: 'Memory workbench service has been shut down.'
};

class PrincipalRequiredError extends Error {
  readonly code = 'memory_workbench_principal_required' as const;
}

function fail(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  code: string,
  message: string
): FastifyReply {
  return reply.code(status).send({ error: { code, message, requestId: request.id } });
}

function sendError(error: unknown, request: FastifyRequest, reply: FastifyReply): FastifyReply {
  if (error instanceof MemoryWorkbenchError || error instanceof PrincipalRequiredError) {
    return fail(
      reply,
      request,
      ERROR_STATUS[error.code] ?? 500,
      error.code,
      ERROR_MESSAGE[error.code] ?? error.message
    );
  }
  return fail(
    reply,
    request,
    503,
    'memory_workbench_plugin_unavailable',
    'Memory plugin is unavailable.'
  );
}

function attemptToWire(attempt: MemoryPushAttempt | null) {
  if (!attempt) return undefined;
  return {
    id: attempt.id,
    itemId: attempt.itemId,
    pluginId: attempt.pluginId,
    status: attempt.status,
    ...(attempt.sessionId !== '' ? { sessionId: attempt.sessionId } : {}),
    ...(attempt.error !== '' ? { error: attempt.error } : {}),
    startedAt: attempt.startedAt.toISOString(),
    ...(attempt.finishedAt ? { finishedAt: attempt.finishedAt.toISOString() } : {})
  };
}

/** Legacy memoryItemDTO wire shape (omitempty fields omitted). */
function itemToWire(item: MemoryWorkbenchItem) {
  return {
    id: item.id,
    occurredAt: item.occurredAt ? item.occurredAt.toISOString() : null,
    title: item.title,
    summary: item.summary,
    source: item.source,
    kind: item.kind,
    ...(item.sessionId !== '' ? { sessionId: item.sessionId } : {}),
    ...(item.sourcePath !== '' ? { sourcePath: item.sourcePath } : {}),
    ...(item.rawMarkdown !== '' ? { rawMarkdown: item.rawMarkdown } : {}),
    links: item.links.map((link) => ({ to: link.to, rel: link.rel })),
    pluginStatus: item.pluginStatus,
    ...(item.sourceChannel !== '' ? { sourceChannel: item.sourceChannel } : {}),
    ...(item.attachmentCount !== 0 ? { attachmentCount: item.attachmentCount } : {}),
    ...(item.trajectoryCount !== 0 ? { trajectoryCount: item.trajectoryCount } : {}),
    ...(item.revision !== 0 ? { revision: item.revision } : {}),
    ...(item.updatedAt.getTime() !== 0 ? { updatedAt: item.updatedAt.toISOString() } : {}),
    ...(item.contentDigest !== '' ? { contentDigest: item.contentDigest } : {}),
    ...(item.importBatchId !== '' ? { importBatchId: item.importBatchId } : {}),
    ...(item.latestPush ? { latestPush: attemptToWire(item.latestPush) } : {})
  };
}

/** Legacy itemFromDTO. */
function itemFromWire(raw: Record<string, unknown>): MemoryWorkbenchItem {
  const str = (key: string): string => (typeof raw[key] === 'string' ? (raw[key] as string) : '');
  const num = (key: string): number => (typeof raw[key] === 'number' ? (raw[key] as number) : 0);
  const occurredRaw = raw['occurredAt'];
  const linksRaw = Array.isArray(raw['links']) ? (raw['links'] as Record<string, unknown>[]) : [];
  return {
    id: str('id'),
    occurredAt:
      typeof occurredRaw === 'string' && occurredRaw !== '' ? new Date(occurredRaw) : null,
    title: str('title'),
    summary: str('summary'),
    source: str('source'),
    kind: str('kind'),
    sessionId: str('sessionId'),
    sourcePath: str('sourcePath'),
    rawMarkdown: str('rawMarkdown'),
    links: linksRaw.map((link) => ({
      to: typeof link['to'] === 'string' ? link['to'] : '',
      rel: typeof link['rel'] === 'string' ? link['rel'] : ''
    })),
    pluginStatus: str('pluginStatus'),
    sourceChannel: str('sourceChannel'),
    attachmentCount: num('attachmentCount'),
    trajectoryCount: num('trajectoryCount'),
    revision: 0,
    updatedAt: new Date(0),
    contentDigest: '',
    importBatchId: '',
    latestPush: null
  };
}

export function registerMemoryWorkbenchRoutes(
  app: FastifyInstance,
  options: MemoryWorkbenchRouteOptions
): void {
  const { service, resolveActor } = options;

  const actorOf = (request: FastifyRequest): { tenantId: string; userId: string } => {
    const actor = resolveActor(request);
    if (actor.tenantId.trim() === '' || actor.userId.trim() === '') {
      throw new PrincipalRequiredError('Authenticated tenant and user are required.');
    }
    return actor;
  };

  const requireService = (): MemoryWorkbenchService => {
    if (service === null) {
      throw new MemoryWorkbenchError(
        'memory_workbench_storage_unavailable',
        'Memory workbench storage unavailable.'
      );
    }
    return service;
  };

  app.post(
    '/api/v1/memory-workbench/items/list',
    { bodyLimit: MAX_REQUEST_BYTES },
    async (request, reply) => {
      try {
        const actor = actorOf(request);
        const body = (request.body ?? {}) as {
          source?: string;
          kind?: string;
          pluginStatus?: string;
          keyword?: string;
          from?: string;
          to?: string;
        };
        const items = await requireService().query(actor.tenantId, actor.userId, {
          source: typeof body.source === 'string' ? body.source : '',
          kind: typeof body.kind === 'string' ? body.kind : '',
          pluginStatus: typeof body.pluginStatus === 'string' ? body.pluginStatus : '',
          keyword: typeof body.keyword === 'string' ? body.keyword : '',
          from: typeof body.from === 'string' && body.from !== '' ? new Date(body.from) : null,
          to: typeof body.to === 'string' && body.to !== '' ? new Date(body.to) : null
        });
        return reply.send({ data: items.map(itemToWire) });
      } catch (error) {
        return sendError(error, request, reply);
      }
    }
  );

  app.get('/api/v1/memory-workbench/items/detail', async (request, reply) => {
    try {
      const actor = actorOf(request);
      const id = (request.query as { id?: string }).id ?? '';
      return reply.send({
        data: itemToWire(await requireService().get(actor.tenantId, actor.userId, id))
      });
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.post(
    '/api/v1/memory-workbench/import',
    { bodyLimit: MAX_REQUEST_BYTES },
    async (request, reply) => {
      try {
        const actor = actorOf(request);
        const body = (request.body ?? {}) as {
          adapter?: string;
          bundleName?: string;
          items?: Record<string, unknown>[];
        };
        const items = Array.isArray(body.items) ? body.items.map(itemFromWire) : [];
        const imported = await requireService().import(
          actor.tenantId,
          actor.userId,
          typeof body.adapter === 'string' ? body.adapter : '',
          items
        );
        return reply.send({
          data: imported.map(itemToWire),
          imported: imported.length,
          bundleName: typeof body.bundleName === 'string' ? body.bundleName : ''
        });
      } catch (error) {
        return sendError(error, request, reply);
      }
    }
  );

  app.post(
    '/api/v1/memory-workbench/graph',
    { bodyLimit: MAX_REQUEST_BYTES },
    async (request, reply) => {
      try {
        const actor = actorOf(request);
        const body = (request.body ?? {}) as { centerId?: string };
        const graph = await requireService().graph(
          actor.tenantId,
          actor.userId,
          typeof body.centerId === 'string' ? body.centerId : ''
        );
        return reply.send({
          data: {
            nodes: graph.nodes.map((node) => ({
              id: node.id,
              title: node.title,
              kind: node.kind,
              source: node.source,
              occurredAt: node.occurredAt ? node.occurredAt.toISOString() : null
            })),
            edges: graph.edges.map((edge) => ({ from: edge.from, to: edge.to, rel: edge.rel }))
          }
        });
      } catch (error) {
        return sendError(error, request, reply);
      }
    }
  );

  app.post('/api/v1/memory-workbench/plugin/health', async (request, reply) => {
    try {
      const actor = actorOf(request);
      const result = await requireService().health();
      const cordisPlugins = options.cordis
        ? cordisSessionItems(
            (await options.cordis(actor)).filter(
              (document) =>
                document.product.sourceNamespace === 'bundled' &&
                ['memory', 'memory-workbench'].includes(document.product.packageKey)
            )
          )
        : null;
      const connections = result.plugins.map((plugin) => ({
        id: plugin.id,
        name: plugin.name,
        baseUrl: plugin.baseUrl,
        status: plugin.status,
        error: plugin.error,
        data: plugin.data ?? null
      }));
      return reply.send({
        status: result.status,
        connected: result.connected,
        plugins: cordisPlugins ? [] : connections,
        ...(cordisPlugins ? { cordisPlugins, connections } : {}),
        adapters: result.adapters.map((adapter) => ({
          id: adapter.id,
          name: adapter.name,
          description: adapter.description,
          hasSample: adapter.hasSample
        }))
      });
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.post(
    '/api/v1/memory-workbench/plugin/sessions/list',
    { bodyLimit: MAX_REQUEST_BYTES },
    async (request, reply) => {
      try {
        const actor = actorOf(request);
        const body = (request.body ?? {}) as { pluginId?: string };
        const data = await requireService().sessions(
          actor.tenantId,
          actor.userId,
          typeof body.pluginId === 'string' ? body.pluginId : ''
        );
        return reply.send({ data });
      } catch (error) {
        return sendError(error, request, reply);
      }
    }
  );

  app.post(
    '/api/v1/memory-workbench/plugin/files/list',
    { bodyLimit: MAX_REQUEST_BYTES },
    async (request, reply) => {
      try {
        const actor = actorOf(request);
        const body = (request.body ?? {}) as { pluginId?: string; uri?: string };
        const data = await requireService().listDirectory(
          actor.tenantId,
          actor.userId,
          typeof body.pluginId === 'string' ? body.pluginId : '',
          typeof body.uri === 'string' ? body.uri : ''
        );
        return reply.send({ data });
      } catch (error) {
        return sendError(error, request, reply);
      }
    }
  );

  app.post(
    '/api/v1/memory-workbench/plugin/files/read',
    { bodyLimit: MAX_REQUEST_BYTES },
    async (request, reply) => {
      try {
        const actor = actorOf(request);
        const body = (request.body ?? {}) as { pluginId?: string; uri?: string };
        const data = await requireService().readFile(
          actor.tenantId,
          actor.userId,
          typeof body.pluginId === 'string' ? body.pluginId : '',
          typeof body.uri === 'string' ? body.uri : ''
        );
        return reply.send({ data });
      } catch (error) {
        return sendError(error, request, reply);
      }
    }
  );

  app.post(
    '/api/v1/memory-workbench/plugin/search',
    { bodyLimit: MAX_REQUEST_BYTES },
    async (request, reply) => {
      try {
        const actor = actorOf(request);
        const body = (request.body ?? {}) as {
          pluginId?: string;
          mode?: string;
          query?: string;
          topK?: number;
        };
        const data = await requireService().search(
          actor.tenantId,
          actor.userId,
          typeof body.pluginId === 'string' ? body.pluginId : '',
          typeof body.mode === 'string' ? body.mode : '',
          typeof body.query === 'string' ? body.query : '',
          typeof body.topK === 'number' ? body.topK : 0
        );
        return reply.send({ data });
      } catch (error) {
        return sendError(error, request, reply);
      }
    }
  );

  app.post(
    '/api/v1/memory-workbench/plugin/push',
    { bodyLimit: MAX_REQUEST_BYTES },
    async (request, reply) => {
      try {
        const actor = actorOf(request);
        const body = (request.body ?? {}) as { pluginId?: string; ids?: string[] };
        const ids = Array.isArray(body.ids)
          ? body.ids.filter((id): id is string => typeof id === 'string')
          : [];
        if (ids.length === 0 || ids.length > 100) {
          throw new MemoryWorkbenchError(
            'memory_workbench_invalid',
            'Memory workbench request is invalid.'
          );
        }
        const results = await requireService().push(
          actor.tenantId,
          actor.userId,
          typeof body.pluginId === 'string' ? body.pluginId : '',
          ids
        );
        return reply.send({
          data: results.map((result) => ({
            ...(result.attemptId !== '' ? { attemptId: result.attemptId } : {}),
            ...(result.pluginId !== '' ? { pluginId: result.pluginId } : {}),
            id: result.id,
            status: result.status,
            ...(result.sessionId !== '' ? { sessionId: result.sessionId } : {}),
            ...(result.error !== '' ? { error: result.error } : {})
          }))
        });
      } catch (error) {
        return sendError(error, request, reply);
      }
    }
  );
}

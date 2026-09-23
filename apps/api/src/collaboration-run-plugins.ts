import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { RunRecord, RunStore } from '@keeco/agent-runtime';
import type { CollaborationService, OuterRunRecord } from '@keeco/collaboration';
import { z } from 'zod';

export interface CollaborationRunPluginRouteOptions {
  service: Pick<CollaborationService, 'getCollaboration' | 'getOuterRun' | 'membership'>;
  ledger: Pick<RunStore, 'getRun'>;
  workspaceId: string;
  resolveActor: (
    request: FastifyRequest
  ) =>
    | { tenantId: string; userId: string }
    | null
    | Promise<{ tenantId: string; userId: string } | null>;
}

const querySchema = z.strictObject({
  collaborationId: z.string().trim().min(1).max(256),
  runId: z.string().trim().min(1).max(256)
});

const revisionSchema = querySchema.extend({
  stepId: z.string().trim().min(1).max(256),
  expectedRevision: z.number().int().positive(),
  revisionToken: z.string().max(512),
  attachPluginIds: z.array(z.string().trim().min(1).max(256)).max(64),
  detachPluginIds: z.array(z.string().trim().min(1).max(256)).max(64)
});

const fail = (reply: FastifyReply, status: number, code: string, message: string) =>
  reply.code(status).send({
    error: { code, message, requestId: reply.request.id }
  });

function pluginItems(run: RunRecord) {
  const byPluginKey = new Map<
    string,
    {
      id: string;
      installationHandle: string;
      packageKey: string;
      pluginKey: string;
      contract: 'plugin.invoke';
      category: 'tool';
      name: string;
      summary: string;
      providerName: string;
      availability: 'unavailable';
      configurationRequired: false;
      configurationStatus: 'not_required';
      configurationSource: 'none';
      configurationRevision: string;
      selectable: false;
      removable: false;
      statusDetail: string;
      abilities: { id: string; kind: 'tool'; effect: 'external' }[];
      surfaces: [];
    }
  >();
  for (const tool of run.binding?.tools ?? []) {
    const plugin = tool.plugin;
    if (!plugin) continue;
    const current = byPluginKey.get(plugin.packageKey);
    const operations = new Set([
      ...(current?.abilities.map((ability) => ability.id) ?? []),
      ...tool.operations
    ]);
    byPluginKey.set(plugin.packageKey, {
      id: plugin.packageKey,
      installationHandle: plugin.installationId,
      packageKey: plugin.packageKey,
      pluginKey: plugin.packageKey,
      contract: 'plugin.invoke',
      category: 'tool',
      name: plugin.packageKey,
      summary: '',
      providerName: plugin.provider?.sourceId ?? plugin.packageKey,
      availability: 'unavailable',
      configurationRequired: false,
      configurationStatus: 'not_required',
      configurationSource: 'none',
      configurationRevision: plugin.packageDigest,
      selectable: false,
      removable: false,
      statusDetail: '本轮执行已密封；当前授权仍会在每次调用时重新校验。',
      abilities: [...operations]
        .sort()
        .map((operation) => ({ id: operation, kind: 'tool', effect: 'external' })),
      surfaces: []
    });
  }
  return [...byPluginKey.values()].sort((left, right) => left.id.localeCompare(right.id));
}

function selectedPluginIds(run: OuterRunRecord, innerRuns: readonly RunRecord[]) {
  const ids = new Set<string>();
  for (const branch of run.branches ?? []) {
    for (const capability of branch.tools ?? []) {
      if (capability.startsWith('plugin.') && capability.length > 'plugin.'.length) {
        ids.add(capability.slice('plugin.'.length));
      }
    }
  }
  for (const inner of innerRuns) {
    for (const tool of inner.binding?.tools ?? []) {
      if (tool.plugin) ids.add(tool.plugin.packageKey);
    }
  }
  return [...ids].sort();
}

/**
 * Read-only projection of the exact Plugin closure sealed with one public
 * Collaboration Run. The current execution binding is immutable, so the
 * revision command is an explicit conflict rather than a pretend mutation.
 */
export function registerCollaborationRunPluginRoutes(
  app: FastifyInstance,
  options: CollaborationRunPluginRouteOptions
): void {
  const load = async (
    request: FastifyRequest,
    reply: FastifyReply,
    input: { collaborationId: string; runId: string }
  ) => {
    const actor = await options.resolveActor(request);
    if (!actor) {
      fail(reply, 401, 'authentication_required', 'Authentication is required.');
      return null;
    }
    const collaboration = await options.service.getCollaboration(input.collaborationId);
    const member = collaboration
      ? await options.service.membership(input.collaborationId, 'human', actor.userId)
      : null;
    if (
      !collaboration ||
      collaboration.tenantId !== actor.tenantId ||
      collaboration.workspaceId !== options.workspaceId ||
      member?.status !== 'active'
    ) {
      fail(reply, 404, 'collaboration_run_not_found', 'Collaboration run not found.');
      return null;
    }
    const run = await options.service.getOuterRun(input.runId);
    if (
      !run ||
      run.collaborationId !== collaboration.id ||
      run.tenantId !== actor.tenantId ||
      run.workspaceId !== options.workspaceId
    ) {
      fail(reply, 404, 'collaboration_run_not_found', 'Collaboration run not found.');
      return null;
    }
    return run;
  };

  const read = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = querySchema.safeParse(request.query);
    if (!parsed.success)
      return fail(reply, 400, 'invalid_query', 'collaborationId and runId are required.');
    const run = await load(request, reply, parsed.data);
    if (!run) return reply;
    const innerRuns: RunRecord[] = [];
    const groups = [];
    let preparing = false;
    for (const branch of run.branches ?? []) {
      if (!branch.innerRunId) {
        preparing = true;
        continue;
      }
      const inner = await options.ledger.getRun(branch.innerRunId);
      if (!inner || inner.tenantId !== run.tenantId || inner.workspaceId !== run.workspaceId) {
        return fail(
          reply,
          503,
          'collaboration_plugin_projection_unavailable',
          'The sealed child execution is temporarily unavailable.'
        );
      }
      innerRuns.push(inner);
      groups.push({
        stepId: branch.agentId,
        agentName: branch.agentId,
        catalog: {
          revision: inner.leaseGeneration + 1,
          revisionToken: inner.binding?.closureDigest ?? '',
          items: pluginItems(inner),
          availableItems: [],
          canRevise: false
        }
      });
    }
    return reply.send({
      collaborationId: run.collaborationId,
      runId: run.id,
      preparing,
      selectedPluginIds: selectedPluginIds(run, innerRuns),
      groups
    });
  };

  const revise = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = revisionSchema.safeParse(request.body);
    if (!parsed.success)
      return fail(reply, 400, 'invalid_request', 'A complete plugin revision request is required.');
    const run = await load(request, reply, parsed.data);
    if (!run) return reply;
    return fail(
      reply,
      409,
      'collaboration_plugin_revision_immutable',
      'This collaboration run keeps its sealed plugin closure; start a new run to change plugins.'
    );
  };

  app.get('/api/v1/collaboration-runs/plugins', read);
  app.get('/api/self/v1/collaboration-runs/plugins', read);
  app.post('/api/v1/collaboration-runs/plugins/revisions', revise);
  app.post('/api/self/v1/collaboration-runs/plugins/revisions', revise);
}

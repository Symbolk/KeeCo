import type { PluginCatalog } from '@keeco/agent-platform';
import {
  cordisSessionItems,
  cordisSealedItems,
  type CordisCatalogReader
} from '../../../apps/api/src/cordis-plugin-views.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { RunRecord, RunStore } from '@keeco/agent-runtime';
import type { CollaborationCompat } from './collaboration-compat.js';
import { z } from 'zod';

export interface CollaborationRunPluginRouteOptions {
  cordis?: CordisCatalogReader;
  catalog?: PluginCatalog | null;
  /**
   * US11 slice (b): the session-backed translation layer (lazy ref — the
   * mount precedes the session block that composes the compat, the same
   * channel-bridge idiom as the collaboration REST faces; honest 503 if a
   * request ever beats composition, never on the no-database profile).
   */
  compat: () => CollaborationCompat | null;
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

/** The legacy outer branch shape, read structurally (no @keeco/collaboration). */
interface LegacyBranch {
  agentId?: string;
  innerRunId?: string | null;
  tools?: string[];
}

function selectedPluginIds(branches: readonly LegacyBranch[], innerRuns: readonly RunRecord[]) {
  const ids = new Set<string>();
  for (const branch of branches) {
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
 * Collaboration Run. US11 slice (b): the run record comes from the compat
 * translation (the legacy outer row verbatim for historical handles, the
 * ledger row bound to the session for translated ones — one group, no branch
 * structure, exactly the single-run lineage the unified surface keeps). The
 * current execution binding is immutable, so the revision command is an
 * explicit conflict rather than a pretend mutation.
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
    const compat = options.compat();
    if (!compat) {
      fail(
        reply,
        503,
        'collaboration_compat_unavailable',
        'The collaboration translation layer is unavailable on this profile.'
      );
      return null;
    }
    const resolved = await compat.resolve(actor.tenantId, input.collaborationId);
    const member = resolved ? await compat.membershipOf(resolved, 'human', actor.userId) : null;
    const envelope = resolved ? compat.envelope(resolved) : null;
    if (
      !resolved ||
      !envelope ||
      envelope.tenantId !== actor.tenantId ||
      envelope.workspaceId !== options.workspaceId ||
      !member
    ) {
      fail(reply, 404, 'collaboration_run_not_found', 'Collaboration run not found.');
      return null;
    }
    const record = await compat.runRecord(resolved, input.runId);
    // The record's collaborationId echoes the addressed handle under both
    // dispositions (readonly rows carry the historical id, translated records
    // the handle), so this is the one cross-run containment gate.
    if (!record || record.collaborationId !== input.collaborationId) {
      fail(reply, 404, 'collaboration_run_not_found', 'Collaboration run not found.');
      return null;
    }
    return { compat, envelope, record };
  };

  const read = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = querySchema.safeParse(request.query);
    if (!parsed.success)
      return fail(reply, 400, 'invalid_query', 'collaborationId and runId are required.');
    const loaded = await load(request, reply, parsed.data);
    if (!loaded) return reply;
    const { envelope, record } = loaded;
    const actor = (await options.resolveActor(request))!;
    const current = options.cordis
      ? cordisSessionItems(
          await options.cordis(actor),
          options.catalog
            ? await options.catalog.listPlugins(
                { ...actor, workspaceIds: [options.workspaceId], includeAllScopes: false },
                0
              )
            : []
        )
      : null;
    // Historical handles carry their branch structure verbatim; translated
    // handles keep no outer branches — the session's one ledger run IS the
    // sealed closure, projected as a single group.
    const stored = Array.isArray(record.branches) ? (record.branches as LegacyBranch[]) : [];
    const branches: LegacyBranch[] =
      stored.length > 0
        ? stored
        : record.innerRunId
          ? [{ agentId: record.innerRunId, innerRunId: record.innerRunId, tools: [] }]
          : [];
    const innerRuns: RunRecord[] = [];
    const groups = [];
    let preparing = false;
    for (const branch of branches) {
      if (!branch.innerRunId) {
        preparing = true;
        continue;
      }
      const inner = await options.ledger.getRun(branch.innerRunId);
      if (
        !inner ||
        inner.tenantId !== envelope.tenantId ||
        inner.workspaceId !== envelope.workspaceId
      ) {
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
          items: current ? cordisSealedItems(pluginItems(inner), current) : pluginItems(inner),
          availableItems: current
            ? current.map((item) => ({
                ...item,
                selectable: false,
                removable: false,
                statusDetail: `${item.statusDetail} 本轮已密封，变更用于新一轮执行。`
              }))
            : [],
          ...(current ? { revisionPolicy: 'sealed' } : {}),
          canRevise: false
        }
      });
    }
    return reply.send({
      collaborationId: record.collaborationId,
      runId: record.id,
      preparing,
      ...(current
        ? {
            currentPlugins: current.map((item) => ({
              ...item,
              selectable: false,
              removable: false
            }))
          }
        : {}),
      selectedPluginIds: selectedPluginIds(branches, innerRuns),
      groups
    });
  };

  const revise = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = revisionSchema.safeParse(request.body);
    if (!parsed.success)
      return fail(reply, 400, 'invalid_request', 'A complete plugin revision request is required.');
    const loaded = await load(request, reply, parsed.data);
    if (!loaded) return reply;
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

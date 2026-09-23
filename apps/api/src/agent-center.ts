import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  AgentPlatformError,
  type AgentAuthoringService,
  type AgentLifecycleService
} from '@keeco/agent-platform';

/**
 * Legacy agent-center self-service read surface (`/api/self/v1/agent-center/*`)
 * consumed by the imported frontend (home, market, agent launch).
 *
 * Honesty rule: this projects the KeeCo agent-authoring domain, which is a
 * different (finer-grained) model than the legacy AaaS catalog. Until the
 * legacy agent catalog is migrated into KeeCo, the projection lists only
 * installed agents with a live execution pin and neutral presentation defaults — no ratings,
 * no fake usage counts, no launch routes that cannot work. Grants have no
 * KeeCo-domain counterpart yet, so the grants list is an honest empty list
 * rather than a fabricated catalog.
 */

interface AgentCenterRouteOptions {
  service: AgentAuthoringService;
  lifecycle: AgentLifecycleService;
}

export async function executableAgentIds(
  lifecycle: AgentLifecycleService,
  tenantId: string
): Promise<Set<string>> {
  const installations = await lifecycle.listInstallations(tenantId);
  const ids = new Set<string>();
  for (const installation of installations) {
    if (installation.status !== 'installed') continue;
    try {
      await lifecycle.resolveInstalledConfig({ tenantId, agentId: installation.agentId });
      ids.add(installation.agentId);
    } catch (error) {
      if (!(error instanceof AgentPlatformError)) throw error;
    }
  }
  return ids;
}

interface AgentView {
  id: string;
  tenantId: string;
  name: string;
  subtitle: string;
  description: string;
  plugin: string;
  department: string;
  tags: string[];
  listTags: string[];
  icon: string;
  accent: string;
  rating: number;
  usageCount: number;
  launchRoute: string;
  launchQuery: Record<string, never>;
  status: string;
  ownerUserId: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

function toAgentView(record: {
  id: string;
  tenantId: string;
  name: string;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}): AgentView {
  return {
    id: record.id,
    tenantId: record.tenantId,
    name: record.name,
    subtitle: '',
    description: '',
    plugin: '',
    department: '',
    tags: [],
    listTags: [],
    icon: '',
    accent: '',
    rating: 0,
    usageCount: 0,
    launchRoute: '',
    launchQuery: {},
    status: 'enabled',
    ownerUserId: record.createdBy,
    sortOrder: 0,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString()
  };
}

function unauthorized(reply: FastifyReply, request: FastifyRequest): FastifyReply {
  return reply.code(401).send({
    error: { code: 'E100002', message: 'Authentication required', requestId: request.id }
  });
}

export function registerAgentCenterRoutes(
  app: FastifyInstance,
  options: AgentCenterRouteOptions
): void {
  const listFor = async (
    request: FastifyRequest,
    reply: FastifyReply,
    filter: (view: AgentView, userId: string) => boolean
  ): Promise<unknown> => {
    const principal = request.sessionPrincipal;
    if (!principal) return unauthorized(reply, request);
    const tenantId = principal.user.tenantId;
    const executableIds = await executableAgentIds(options.lifecycle, tenantId);
    const agents = (await options.service.listAgents(tenantId)).filter((agent) =>
      executableIds.has(agent.id)
    );
    const userId = principal.user.id;
    const data = agents.map(toAgentView).filter((view) => filter(view, userId));
    return reply.send({ data, total: data.length, hasMore: false });
  };

  app.get('/api/self/v1/agent-center/agents', async (request, reply) =>
    listFor(request, reply, () => true)
  );

  app.get('/api/self/v1/agent-center/agents/mine', async (request, reply) =>
    listFor(request, reply, (view, userId) => view.ownerUserId === userId)
  );

  app.get('/api/self/v1/agent-center/agents/discover', async (request, reply) =>
    listFor(request, reply, () => true)
  );

  app.get('/api/self/v1/agent-center/grants', async (request, reply) => {
    const principal = request.sessionPrincipal;
    if (!principal) return unauthorized(reply, request);
    // No KeeCo-domain grant store yet: the legacy grant catalog migrates
    // later; an empty list is the honest state, not a fake catalog.
    return reply.send({ data: [], total: 0, hasMore: false });
  });
}

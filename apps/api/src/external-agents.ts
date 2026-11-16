import type { FastifyInstance } from 'fastify';
import {
  EXTERNAL_AGENT_MODEL_CONTENT_POLICY,
  EXTERNAL_AGENT_GATEWAY_CONTENT_POLICY,
  externalAgentProviderSchema,
  type ExternalAgentProvider
} from '@keeco/contracts';
import type {
  DesktopExternalAgentDiscovery,
  DesktopExternalAgentSetup,
  DesktopExternalAgentLibrary,
  NativeAgentCatalogLinks
} from '@keeco/plugins/builtin/external-agents';
import { z } from 'zod';
import type { CapabilityPermissions } from '@keeco/execution-plane';

export async function externalAgentAuthorized(
  permissions: CapabilityPermissions,
  userId: string,
  provider: ExternalAgentProvider
) {
  const id = `external.${provider}.run`;
  const snapshot = await permissions.contextsFor(userId, [id], `external:${provider}`);
  const current = snapshot.capabilities.get(id);
  const definition = permissions
    .definitionsFor(snapshot.identity.contexts)
    .find((d) => d.id === id);
  return !!(
    definition?.registered &&
    current?.enabled &&
    current.contexts.some((context) => current.authorizationScope?.contextIds.includes(context.id))
  );
}

export function registerExternalAgentRoutes(
  app: FastifyInstance,
  discovery: DesktopExternalAgentDiscovery,
  permissions: CapabilityPermissions,
  setup?: DesktopExternalAgentSetup,
  library?: Pick<DesktopExternalAgentLibrary, 'read'>,
  links?: Pick<NativeAgentCatalogLinks, 'sync'>
) {
  const enabledPath = '/api/v1/external-agents/:provider/enabled';
  app.route({
    method: ['GET', 'POST'],
    url: enabledPath,
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const actor = request.localActor;
      if (!actor?.ownerId)
        return reply.code(401).send({ error: { code: 'authentication_required' } });
      const params = z.object({ provider: externalAgentProviderSchema }).safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: { code: 'invalid_provider' } });
      const provider = params.data.provider;
      const capability = `external.${provider}.run`;
      const context = await permissions.contexts(actor.userId, capability, `external:${provider}`);
      if (request.method === 'GET')
        return { enabled: context.enabled, revision: context.settingsRevision };
      if (request.headers.origin !== `${request.protocol}://${request.host}`)
        return reply.code(403).send({ error: { code: 'origin_required' } });
      const body = z
        .strictObject({ enabled: z.boolean(), revision: z.number().int().nonnegative() })
        .safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: { code: 'invalid_agent_setting' } });
      try {
        return await permissions.setEnabled(
          actor.userId,
          capability,
          body.data.enabled,
          body.data.revision,
          context.settingsExecutorKey
        );
      } catch (error) {
        if (
          error instanceof Error &&
          [
            'capability_setting_conflict',
            'capability_authorization_unavailable',
            'capability_definition_changed'
          ].includes(error.message)
        )
          return reply.code(409).send({ error: { code: 'agent_availability_changed' } });
        throw error;
      }
    }
  });
  if (links) {
    app.post('/api/v1/external-agents/:provider/catalog/sync', async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const actor = request.localActor;
      if (!actor?.ownerId)
        return reply.code(401).send({ error: { code: 'authentication_required' } });
      if (request.headers.origin !== `${request.protocol}://${request.host}`)
        return reply.code(403).send({ error: { code: 'origin_required' } });
      const parsed = z.object({ provider: externalAgentProviderSchema }).safeParse(request.params);
      if (!parsed.success || !z.strictObject({}).safeParse(request.body).success)
        return reply.code(400).send({ error: { code: 'invalid_catalog_request' } });
      const agent = (await discovery.scan()).find((item) => item.provider === parsed.data.provider);
      if (!agent?.installed || agent.state === 'disabled')
        return reply.code(409).send({ error: { code: 'external_agent_unavailable' } });
      try {
        return await links.sync(
          { tenantId: actor.tenantId, userId: actor.userId },
          parsed.data.provider
        );
      } catch {
        return reply.code(409).send({
          error: {
            code: 'native_catalog_unavailable',
            message: '项目和会话加载未完成，请重新加载。已关联的记录不会重复创建。'
          }
        });
      }
    });
  }
  if (library) {
    app.get('/api/v1/external-agents/:provider/library', async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!request.localActor?.ownerId)
        return reply.code(401).send({ error: { code: 'authentication_required' } });
      const parsed = z.object({ provider: externalAgentProviderSchema }).safeParse(request.params);
      if (!parsed.success) return reply.code(400).send({ error: { code: 'invalid_provider' } });
      const agent = (await discovery.scan()).find((item) => item.provider === parsed.data.provider);
      if (!agent?.installed || agent.state === 'disabled')
        return reply.code(409).send({ error: { code: 'external_agent_unavailable' } });
      // Reading an OS user's native index is not model authentication, execution,
      // or permission to read/write any project represented in that index.
      return library.read(parsed.data.provider);
    });
  }
  app.get('/api/v1/external-agents', async (request, reply) => {
    const actor = request.localActor;
    if (!actor?.ownerId)
      return reply.code(401).send({ error: { code: 'authentication_required' } });
    const accountId = actor.ownerId;
    reply.header('Cache-Control', 'no-store');
    const agents = await discovery.scan();
    // Browsing installed applications must not launch authentication probes.
    // Inventory is never an execution or authorization assertion.
    if ((request.query as { view?: string }).view === 'installation')
      return {
        agents: agents.map((agent) => ({
          ...agent,
          available: false,
          authentication: 'not-checked',
          message: '',
          ...(agent.installed && agent.state !== 'unsupported'
            ? { state: 'connection-required' }
            : {})
        }))
      };
    return {
      pendingIntegrations: await discovery.scanPending(),
      agents: await Promise.all(
        agents.map(async (agent) => {
          const gatewayModel =
            setup &&
            agent.available &&
            ['deepseek-harness', 'openclaw', 'hermes-agent'].includes(agent.provider) &&
            (await setup.view(accountId, agent.provider)).authMode === 'keeco';
          agent = {
            ...agent,
            modelContentPolicy: gatewayModel
              ? EXTERNAL_AGENT_GATEWAY_CONTENT_POLICY
              : EXTERNAL_AGENT_MODEL_CONTENT_POLICY
          };
          if (
            setup &&
            agent.available &&
            !['deepseek-harness', 'openclaw', 'hermes-agent'].includes(agent.provider)
          ) {
            let state = await setup.view(accountId, agent.provider);
            if (
              state.authMode === 'local' &&
              !['signed-in', 'configured'].includes(state.authentication)
            )
              state = await setup
                .check(accountId, agent.provider)
                .catch(() => setup.view(accountId, agent.provider));
            if (!['signed-in', 'configured'].includes(state.authentication))
              return {
                ...agent,
                available: false,
                state:
                  state.authMode === 'local' && state.message
                    ? 'connection-required'
                    : ['opencode', 'zcode', 'workbuddy'].includes(agent.provider)
                      ? 'configuration-required'
                      : 'login-required',
                authentication: state.authentication,
                message: state.message
                  ? state.message
                  : ['opencode', 'zcode', 'workbuddy'].includes(agent.provider)
                    ? '请先配置模型服务地址、API Key 和模型，再允许委托任务'
                    : '请先登录并检查连接，再允许委托任务'
              };
            agent = {
              ...agent,
              authentication: state.authentication,
              message:
                state.authentication === 'configured'
                  ? '连接与模型已配置；实际模型访问将在任务中验证'
                  : '已登录；可在会话中选择此智能体委托任务'
            };
          }
          if (
            !agent.available ||
            (await externalAgentAuthorized(permissions, actor.userId, agent.provider))
          )
            return agent;
          return {
            ...agent,
            available: false,
            state: 'authorization-required',
            message: '请在智能体设置中启用此智能体'
          };
        })
      )
    };
  });
  if (!setup) return;
  const params = z.object({ provider: externalAgentProviderSchema });
  for (const action of [
    'view',
    'check',
    'login',
    'code',
    'cancel',
    'logout',
    'model',
    'connection'
  ] as const) {
    app.route({
      method: action === 'view' ? 'GET' : 'POST',
      url: `/api/v1/external-agents/:provider/setup${action === 'view' ? '' : `/${action}`}`,
      async handler(request, reply) {
        reply.header('Cache-Control', 'no-store');
        if (action !== 'view' && request.headers.origin !== `${request.protocol}://${request.host}`)
          return reply.code(403).send({ error: { code: 'origin_required' } });
        const actor = request.localActor;
        if (!actor?.ownerId)
          return reply.code(401).send({ error: { code: 'authentication_required' } });
        const parsed = params.safeParse(request.params);
        if (!parsed.success) return reply.code(400).send({ error: { code: 'invalid_provider' } });
        const { provider } = parsed.data;
        try {
          const installed = (await discovery.scan()).find((item) => item.provider === provider);
          if (!installed?.installed || ['disabled', 'unsupported'].includes(installed.state))
            return reply.code(409).send({ error: { code: 'external_agent_unavailable' } });
          if (action === 'connection') {
            const body = z
              .strictObject({
                authMode: z.enum(['local', 'oauth', 'api-key', 'keeco']),
                model: z.string().trim().max(160),
                baseUrl: z.string().trim().max(2048).optional(),
                apiKey: z.string().trim().max(16_384).optional()
              })
              .safeParse(request.body);
            if (!body.success)
              return reply.code(400).send({ error: { code: 'invalid_connection' } });
            return await setup.saveConnection(actor.ownerId, provider, body.data);
          }
          if (action === 'model') {
            const body = z
              .strictObject({
                model: z
                  .string()
                  .trim()
                  .max(160)
                  .regex(/^(?:[a-zA-Z0-9][a-zA-Z0-9._:/-]*)?$/)
              })
              .safeParse(request.body);
            if (!body.success) return reply.code(400).send({ error: { code: 'invalid_model' } });
            return await setup.save(actor.ownerId, provider, body.data.model);
          }
          if (action === 'login') return await setup.start(actor.ownerId, provider);
          if (action === 'code') {
            const body = z
              .strictObject({ code: z.string().trim().min(1).max(4096) })
              .safeParse(request.body);
            if (!body.success)
              return reply.code(400).send({ error: { code: 'invalid_login_code' } });
            return await setup.submitCode(actor.ownerId, provider, body.data.code);
          }
          if (action === 'check') return await setup.check(actor.ownerId, provider);
          if (action === 'cancel') return await setup.cancel(actor.ownerId, provider);
          if (action === 'logout') return await setup.logout(actor.ownerId, provider);
          return await setup.view(actor.ownerId, provider);
        } catch {
          return reply.code(409).send({
            error: {
              code: 'external_agent_setup_failed',
              message: '操作未完成，请检查安装、网络或等待当前操作结束后重试。'
            }
          });
        }
      }
    });
  }
}

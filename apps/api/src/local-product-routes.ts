import type { FastifyInstance } from 'fastify';
import { defaultProfile } from '@keeco/branding';
import { isEntityId } from '@keeco/ids';
import { LoginDeviceError, type SqliteAccountIdentityStore } from '@keeco/identity';
import type { MonitorService } from '@keeco/monitor';
import { profileDto } from './branding.js';
import { registerTelemetryRoutes } from './telemetry.js';
import { readSessionToken } from './session-auth.js';

// Composition facts, not OS guesses or account permissions. Cloud resources
// remain separate capabilities until their actual providers are mounted.
export const LOCAL_UNAVAILABLE_FEATURES = [
  'communityModelHub',
  'agentCatalog',
  'sessionAuthoring',
  'asr',
  'loginPresence',
  'accountLoginMethods',
  'sessionRecommendations',
  'knowledge',
  'matterHistory',
  'workflowCatalog',
  'enterpriseDeviceApproval'
];

export function registerLocalProductRoutes(
  app: FastifyInstance,
  options: {
    accounts: SqliteAccountIdentityStore;
    monitor: MonitorService;
    cookieName: string;
    asrAvailable?: boolean;
    agentsAvailable?: boolean;
    creatorAvailable?: boolean;
    optimizationAvailable?: boolean;
  }
) {
  app.get('/api/public/v1/branding', async () => profileDto(defaultProfile(new Date(0))));
  registerTelemetryRoutes(app, { monitor: options.monitor });
  app.register(async (routes) => {
    routes.setErrorHandler((error, request, reply) => {
      if (error instanceof LoginDeviceError)
        return reply
          .code(error.statusCode)
          .send({ error: { code: error.code, message: error.message } });
      request.log.error({ err: error }, 'Local product route failed');
      return reply
        .code(500)
        .send({ error: { code: 'INTERNAL_ERROR', message: 'Request could not be completed' } });
    });
    routes.get('/api/v1/account/devices', (request) =>
      options.accounts.listLoginDevices(
        readSessionToken(request.headers.cookie, options.cookieName) ?? ''
      )
    );
    routes.post('/api/v1/account/devices/:id', async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { action?: unknown } | null;
      if (
        !isEntityId(id) ||
        !body ||
        typeof body.action !== 'string' ||
        !['primary', 'block', 'allow'].includes(body.action) ||
        Object.keys(body).some((k) => k !== 'action')
      )
        return reply
          .code(400)
          .send({ error: { code: 'invalid_request', message: '请选择有效的设备操作。' } });
      await options.accounts.changeLoginDevice(
        readSessionToken(request.headers.cookie, options.cookieName) ?? '',
        id,
        body.action as 'primary' | 'block' | 'allow'
      );
      return { ok: true };
    });
  });
  for (const [path, feature] of [
    ['/api/v1/model-hub', 'communityModelHub'],
    ['/api/self/v1/agent-center/agents', 'agentCatalog'],
    ['/api/self/v1/asr-preference', 'asr'],
    ['/api/v1/session-commands', 'sessionAuthoring'],
    ['/api/v1/sessions/:sessionId/optimizations', 'sessionAuthoring']
  ] as const) {
    if (feature === 'asr' && options.asrAvailable) continue;
    if (feature === 'agentCatalog' && options.agentsAvailable) continue;
    if (path === '/api/v1/session-commands' && options.creatorAvailable) continue;
    if (path === '/api/v1/sessions/:sessionId/optimizations' && options.optimizationAvailable)
      continue;
    app.get(path, async (_request, reply) =>
      reply.code(501).send({
        error: { code: 'host_capability_unavailable', message: '此宿主尚未装配该能力。', feature }
      })
    );
  }
}

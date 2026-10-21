import type { SpeechModelResources } from './speech-models.js';
import { AsrError, type AsrService } from '@keeco/asr';
import type { AccountPrincipal } from '@keeco/identity';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ASR_STREAM_PATH,
  ASR_STREAM_PROTOCOL,
  registerAsrRoutes,
  registerAsrStreamRoute
} from './asr.js';
import { registerLocalWebsocket } from './local-websocket.js';
import { readSessionToken } from './session-auth.js';

export async function mountLocalAsr(
  app: FastifyInstance,
  options: {
    service: () => AsrService | undefined;
    cookieName: string;
    models?: SpeechModelResources;
    validateLegacyStream?: import('./asr.js').AsrStreamRouteOptions['validateLegacyStream'];
    resolve: (token: string) => Promise<AccountPrincipal | null>;
  }
): Promise<void> {
  const service = () => {
    const current = options.service();
    if (!current) throw new AsrError('asr_unavailable', '语音服务暂不可用。');
    return current;
  };
  const resolveActor = (request: FastifyRequest) => {
    const accountId = request.accountPrincipal?.authentication.accountId;
    if (!accountId || !request.localActor)
      throw Object.assign(new Error('Account required'), { statusCode: 401 });
    // The shared service calls this slot userId; the local adapter's key is
    // always the authenticated accountId, never a client-provided user/scope.
    return {
      tenantId: accountId,
      userId: accountId,
      admin: false,
      modelPrincipal: request.localActor
    };
  };
  registerLocalWebsocket(app, ASR_STREAM_PATH, ASR_STREAM_PROTOCOL);
  app.register(async (routes) => {
    routes.addHook('onRequest', async (request, reply) => {
      if (!request.url.startsWith('/api/self/v1/asr-')) return;
      const upgrading = request.headers.upgrade?.toLowerCase() === 'websocket';
      if ((upgrading || request.method === 'POST') && !request.headers.origin) {
        return reply
          .code(403)
          .send({ error: { code: 'local_origin_required', message: '需要本机应用来源。' } });
      }
      if (!upgrading) return;
      const token = readSessionToken(request.headers.cookie, options.cookieName);
      const accountId = resolveActor(request).userId;
      const timer = setInterval(() => {
        void options
          .resolve(token ?? '')
          .then((principal) => {
            if (principal?.authentication.accountId !== accountId) request.raw.socket.destroy();
          })
          .catch(() => request.raw.socket.destroy());
      }, 1000);
      timer.unref();
      request.raw.socket.once('close', () => clearInterval(timer));
    });
    registerAsrRoutes(routes, {
      service,
      resolveActor,
      models: options.models,
      personalOnly: true
    });
    registerAsrStreamRoute(routes, { service, resolveActor, models: options.models,
      ...(options.validateLegacyStream ? { validateLegacyStream: options.validateLegacyStream } : {}) });
  });
}

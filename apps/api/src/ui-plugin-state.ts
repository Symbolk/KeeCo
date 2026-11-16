import { createUIPluginStateReader } from '@keeco/plugins/composition/ui-state';
import type { Composition } from '@keeco/plugins/composition';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { PluginClientModule } from '@keeco/contracts';

/** Read-only Loader facts; these never grant execution or management rights. */
export function registerUIPluginState(
  app: FastifyInstance,
  options: {
    authenticated(request: FastifyRequest): boolean;
    snapshot: Composition['snapshot'];
    clientModules?(request: FastifyRequest): Promise<PluginClientModule[]>;
  }
) {
  // Protocol incarnation, not an entity ID; changes on backend restart.
  const incarnation = randomBytes(12).toString('hex');
  const snapshot = createUIPluginStateReader(incarnation, options.snapshot);
  app.get('/api/v1/ui-plugins', async (request, reply) => {
    reply.header('cache-control', 'private, no-store');
    if (!options.authenticated(request))
      return reply
        .code(401)
        .send({ error: { code: 'authentication_required', message: 'Authentication required.' } });
    return {
      ...snapshot(),
      ...(options.clientModules ? { modules: await options.clientModules(request) } : {})
    };
  });
}

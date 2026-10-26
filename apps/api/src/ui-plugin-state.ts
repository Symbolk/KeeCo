import { createUIPluginStateReader, type UIPluginBinding } from '@keeco/plugins/composition/ui-state';
import { randomBytes } from 'node:crypto';
import { symbols } from '@keeco/cordis';
import type { FastifyInstance, FastifyRequest } from 'fastify';

/** Read-only process facts. These bindings never grant execution or plugin-management rights. */
export function registerUIPluginState(
  app: FastifyInstance,
  options: {
    authenticated(request: FastifyRequest): boolean;
    bindings: readonly UIPluginBinding[];
  }
) {
  // Protocol incarnation, not an entity ID; changes on backend restart.
  const incarnation = randomBytes(12).toString('hex');
  const snapshot = createUIPluginStateReader(incarnation, options.bindings.map(binding => ({
    ...binding,
    current: () => {
      const current = binding.current();
      return current && ((current as { [symbols.original]?: object })[symbols.original] ?? current);
    }
  })));
  app.get('/api/v1/ui-plugins', async (request, reply) => {
    reply.header('cache-control', 'private, no-store');
    if (!options.authenticated(request))
      return reply
        .code(401)
        .send({ error: { code: 'authentication_required', message: 'Authentication required.' } });
    return snapshot();
  });
}

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { StandardPluginError } from '@keeco/plugin-platform';
import { z } from 'zod';
import type { CapabilityPermissions } from '@keeco/execution-plane';

function requestInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw Object.assign(new Error('invalid_application_permission_request'), { statusCode: 400 });
  return parsed.data;
}

export function registerApplicationSettingsRoutes(
  app: FastifyInstance,
  owner: (
    request: FastifyRequest,
    itemId: string
  ) => Promise<{
    permissions: CapabilityPermissions;
    source: import('@keeco/identity').IdentityAuthentication;
    policy: { key: string; capabilities: readonly string[] };
  }>,
  base: string
) {
  const resolve = async (request: FastifyRequest) => {
    try {
      return await owner(request, requestInput(z.uuid(), (request.params as { id: string }).id));
    } catch (error) {
      if (
        error instanceof StandardPluginError &&
        (error.code === 'not_found' || error.code === 'unauthorized')
      )
        throw Object.assign(new Error('application_permission_out_of_scope'), { statusCode: 403 });
      throw error;
    }
  };
  app.get(base, async (request) => {
    const { permissions, source, policy } = await resolve(request);
    const snapshot = await permissions.snapshot(source, policy.key);
    return {
      ...snapshot,
      capabilities: snapshot.capabilities.filter((item) => policy.capabilities.includes(item.id)),
      grants: snapshot.grants.filter((item) => item.executorKey === policy.key),
      executors: [],
      executorNames: {}
    };
  });
  for (const path of ['mode', 'batch']) {
    app.post(`${base}/${path}`, async (request, reply) => {
      await resolve(request);
      return reply.code(410).send({ error: { code: 'use_installation_switch' } });
    });
  }
}

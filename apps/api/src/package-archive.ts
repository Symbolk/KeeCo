import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ArchivedApplicationPackages } from '@keeco/app-store';
import type { ArchivedPackageOwner } from '@keeco/contracts';

export function packageArchiveOwner(request: FastifyRequest): ArchivedPackageOwner | null {
  if (request.localActor) return { kind: 'local-owner', id: request.localActor.ownerId };
  const id =
    request.accountPrincipal?.authentication.accountId ?? request.sessionPrincipal?.accountId;
  return id ? { kind: 'account', id } : null;
}

/** Read-only recovery uses the original package owner and host key. */
export function registerPackageArchive(
  app: FastifyInstance,
  archive: () => ArchivedApplicationPackages | undefined,
  registeredPrograms: () => readonly string[] = () => []
) {
  const root = '/api/v1/standard-plugins/package-archive';
  app.get(root, async (request, reply) => {
    const owner = packageArchiveOwner(request);
    if (!owner) return reply.code(401).send();
    const store = archive();
    if (!store) return reply.code(503).send();
    return reply.header('Cache-Control', 'private, no-store').send(await store.list(owner));
  });
  app.get<{ Params: { digest: string } }>(
    root + '/:digest/mcp-registrations',
    async (request, reply) => {
      const owner = packageArchiveOwner(request);
      if (!owner) return reply.code(401).send();
      const { digest } = request.params;
      if (!/^sha256:[a-f0-9]{64}$/.test(digest)) return reply.code(400).send();
      const store = archive();
      if (!store) return reply.code(503).send();
      return reply
        .header('Cache-Control', 'private, no-store')
        .send(await store.mcpRegistrations(owner, digest, registeredPrograms()));
    }
  );
  app.get<{ Params: { digest: string } }>(root + '/:digest', async (request, reply) => {
    const owner = packageArchiveOwner(request);
    if (!owner) return reply.code(401).send();
    const store = archive();
    if (!store) return reply.code(503).send();
    const { digest } = request.params;
    if (!/^sha256:[a-f0-9]{64}$/.test(digest)) return reply.code(400).send();
    const bytes = await store.read(owner, digest);
    if (!bytes) return reply.code(404).send();
    return reply
      .header('Cache-Control', 'private, no-store')
      .header('Content-Disposition', `attachment; filename="package-${digest.slice(7)}.json"`)
      .send(bytes);
  });
}

import Fastify from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { ArtifactService, InMemoryArtifactMetaStore, InMemoryBlobStore } from '@keeco/artifacts';
import { StandardPluginService, SqliteStandardPluginStore } from '@keeco/plugin-platform';
import { registerStandardPluginRoutes } from '../apps/api/src/standard-plugin-import.js';

it('creates a personal MCP installation, rejects invalid endpoints and preserves receipts across restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-custom-mcp-'));
  let db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
  const app = Fastify();
  const original = {
    tenantId: newEntityId(),
    subjectId: newEntityId(),
    subjectKind: 'user' as const
  };
  let actor: typeof original | null = original;
  let allowed = true;
  let installAllowed = false;
  const artifacts = new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore());
  const setup = async () =>
    new StandardPluginService(await SqliteStandardPluginStore.open(db), {
      artifacts,
      authority: {
        authorize: async (_actor, action) => allowed && (action !== 'install' || installAllowed)
      }
    });
  let service = await setup();
  registerStandardPluginRoutes(app, { service, resolveActor: () => actor });
  const url = '/api/v1/standard-plugins/custom-connectors';
  const payload = {
    name: '我的工具',
    url: 'https://example.com/mcp',
    transport: 'streamable-http',
    idempotencyKey: 'request-1'
  };
  const create = (body = payload) => app.inject({ method: 'POST', url, payload: body });
  try {
    actor = null;
    expect((await create()).statusCode).toBe(401);
    actor = original;
    allowed = false;
    expect((await create()).statusCode).toBe(403);
    allowed = true;
    for (const endpoint of [
      'http://example.com/mcp',
      'https://user:secret@example.com/mcp',
      'https://example.com/mcp#fragment',
      'file:///tmp/mcp'
    ])
      expect((await create({ ...payload, url: endpoint })).statusCode).toBe(400);
    expect((await create({ ...payload, transport: 'sse' })).statusCode).toBe(400);
    expect(
      (await app.inject({ method: 'POST', url, payload: { ...payload, scopeId: 'someone-else' } }))
        .statusCode
    ).toBe(400);
    // A failed install leaves a recoverable import; retry completes the same package.
    expect((await create()).statusCode).toBe(403);
    expect((await app.inject({ url })).json().connectors).toEqual([]);
    installAllowed = true;
    const first = await create();
    expect(first.statusCode, first.body).toBe(200);
    const connector = first.json().connector;
    expect(connector).toMatchObject({ name: '我的工具', status: 'installed_disabled' });
    expect(connector.installationId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect((await create()).json().connector).toEqual(connector);
    expect((await create({ ...payload, url: 'https://other.example/mcp' })).statusCode).toBe(409);
    const snapshot = await service.inspect(original, connector.installationId);
    expect(snapshot.installation).toMatchObject({
      scopeKind: 'user',
      scopeId: original.subjectId,
      desiredState: 'disabled'
    });
    expect(snapshot.revision.components[0]).toMatchObject({
      kind: 'mcp-server',
      descriptor: { config: { type: 'streamable-http', url: payload.url } }
    });
    expect((await app.inject({ url })).json().connectors).toHaveLength(1);
    actor = { ...original, subjectId: newEntityId() };
    expect((await app.inject({ url })).json().connectors).toEqual([]);
    await db.close();
    db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
    service = await setup();
    const restored = await service.inspect(original, connector.installationId);
    expect(restored.installation).toEqual(snapshot.installation);
    expect(restored.revision.digest).toBe(snapshot.revision.digest);
  } finally {
    await app.close();
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});

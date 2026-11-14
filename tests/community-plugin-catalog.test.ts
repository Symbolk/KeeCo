import { createServer } from 'node:http';
import { once } from 'node:events';
import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { StandardPluginError } from '@keeco/plugin-platform';
import { registerCommunityPluginCatalog } from '../apps/api/src/community-plugin-catalog.js';

it('reads only the configured source with catalog permission and builds links on its public origin', async () => {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(req.url!);
    if (req.url?.includes('locale=zh-CN'))
      return res.writeHead(302, { location: '/unexpected' }).end();
    res.end(
      JSON.stringify([
        {
          id: 'plugin/a',
          kind: 'plugin',
          name: 'Community plugin',
          summary: 'An example',
          sourceUrl: 'https://untrusted.invalid'
        },
        ...[
          ['mcp-a', 'plugin', 'mcp'],
          ['skill-a', 'skill', 'native'],
          ['agent-a', 'agent', 'agent']
        ].map(([id, kind, protocol]) => ({ id, name: id, kind, protocol, summary: '' }))
      ])
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing fixture port');
  const app = Fastify();
  try {
    registerCommunityPluginCatalog(app, {
      community: {
        origin: 'http://127.0.0.1:' + address.port,
        publicOrigin: 'https://example.org'
      },
      resolveActor: (req) =>
        req.headers.authorization
          ? { tenantId: 'tenant', subjectId: req.headers.authorization, subjectKind: 'user' }
          : null,
      service: {
        assertAction: async (actor, action) => {
          if (actor.subjectId !== 'reader' || action !== 'read')
            throw new StandardPluginError('unauthorized', 'Denied');
        }
      }
    });
    const url = '/api/v1/plugins/markets/community';
    expect((await app.inject({ url })).statusCode).toBe(401);
    expect((await app.inject({ url, headers: { authorization: 'denied' } })).statusCode).toBe(403);
    expect(requests).toEqual([]);
    const read = () =>
      app.inject({ url: url + '?locale=en', headers: { authorization: 'reader' } });
    const response = await read();
    expect(response.json()).toMatchObject({
      configured: true,
      plugins: [
        { id: 'plugin/a', detailUrl: 'https://example.org/hub/plugins/detail?id=plugin%2Fa' },
        { id: 'mcp-a', detailUrl: 'https://example.org/hub/plugins/detail?id=mcp-a' }
      ]
    });
    expect(requests[0]).toBe('/api/capabilities?hub=capabilities&locale=en&sort=name');
    for (const [category, hub, detailPath, id] of [
      ['agents', 'agents', 'agents', 'agent-a'],
      ['skills', 'skills', 'skills', 'skill-a'],
      ['mcp', 'capabilities', 'mcps', 'mcp-a']
    ]) {
      const filtered = await app.inject({
        url: url + '?locale=en&category=' + category,
        headers: { authorization: 'reader' }
      });
      expect(filtered.statusCode).toBe(200);
      expect(filtered.json().plugins).toEqual([
        expect.objectContaining({
          id,
          detailUrl: `https://example.org/hub/${detailPath}/detail?id=${id}`
        })
      ]);
      const params = new URL(requests.at(-1)!, 'http://localhost').searchParams;
      expect(params.get('hub')).toBe(hub);
      if (category === 'mcp')
        expect(Object.fromEntries(params)).toMatchObject({ kind: 'plugin', protocol: 'mcp' });
    }
    expect(
      (await app.inject({ url: url + '?category=invalid', headers: { authorization: 'reader' } }))
        .statusCode
    ).toBe(400);
    expect((await app.inject({ url, headers: { authorization: 'reader' } })).statusCode).toBe(502);
    expect(requests).toHaveLength(5);
  } finally {
    await app.close();
    await new Promise<void>((done, reject) =>
      server.close((error) => (error ? reject(error) : done()))
    );
  }
});
it('rejects credentials or a path in either community origin', () => {
  for (const key of ['origin', 'publicOrigin']) {
    for (const value of ['https://reader:password@example.org', 'https://example.org/path']) {
      expect(
        configSchema.safeParse({ pluginCommunity: { origin: 'https://example.org', [key]: value } })
          .success
      ).toBe(false);
    }
  }
});

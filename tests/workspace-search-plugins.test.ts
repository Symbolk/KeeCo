import Fastify from 'fastify';
import type { Pool } from 'pg';
import { expect, it, vi } from 'vitest';
import type { StandardRevision } from '@keeco/plugin-platform';
import { newEntityId } from '@keeco/ids';
import { registerWorkspaceSearchRoutes } from '../apps/api/src/workspace-search.js';
import { searchStandardPlugins } from '../apps/api/src/workspace-search-plugins.js';

it('searches current plugin revisions using the workspace actor and links to the same package', async () => {
  const actor = { tenantId: newEntityId(), userId: newEntityId() };
  const revisions = Array.from(
    { length: 25 },
    (_, index) =>
      ({
        packageId: newEntityId(),
        packageKey: '@team/pkg-' + index,
        createdAt: new Date(index * 1000).toISOString(),
        originalManifest: { name: 'Needle ' + index },
        components: [],
        digest: 'digest-' + index
      }) as unknown as StandardRevision
  );
  const listRevisions = vi
    .fn()
    .mockResolvedValue([
      ...revisions,
      { ...revisions[0], packageId: newEntityId(), originalManifest: { name: 'obsolete' } }
    ]);
  const app = Fastify();
  let available = true;
  registerWorkspaceSearchRoutes(app, {
    pool: { query: vi.fn().mockResolvedValue({ rows: [] }) } as unknown as Pool,
    resolveActor: () => actor,
    searchPlugins: (who, lang, query, take) =>
      searchStandardPlugins(available ? { listRevisions } : undefined, [], who, lang, query, take)
  });
  const search = async (query: string, offset = 0) =>
    (
      await app.inject({
        method: 'POST',
        url: '/api/v1/search/query',
        payload: { query, category: 'capabilities', language: 'en', offset }
      })
    ).json();
  try {
    const first = await search('Needle');
    expect(listRevisions).toHaveBeenCalledWith({
      tenantId: actor.tenantId,
      subjectId: actor.userId,
      subjectKind: 'user'
    });
    expect(first.unavailable).toEqual([]);
    expect(first.items).toHaveLength(20);
    expect(first.items[0]).toMatchObject({
      id: revisions.at(-1)!.packageId,
      href: '/market/plugins?plugin=%40team%2Fpkg-24',
      kind: 'standard-plugin',
      location: 'Plugins'
    });
    const second = await search('Needle', 20);
    expect(second.items).toHaveLength(5);
    expect(second.hasMore).toBe(false);
    expect((await search('obsolete')).items).toEqual([]);
    available = false;
    expect((await search('Needle')).unavailable).toEqual(['capabilities']);
  } finally {
    await app.close();
  }
});

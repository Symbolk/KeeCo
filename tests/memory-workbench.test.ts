import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  InMemoryMemoryWorkbenchStore,
  MemoryWorkbenchService,
  PgMemoryWorkbenchStore,
  memoryImportDigest,
  memoryImportAdapters,
  openClawSample,
  validateUserURI,
  type MemoryWorkbenchItem,
  type MemoryWorkbenchPlugin,
  type MemoryWorkbenchStore
} from '@keeco/memory-workbench';
import {
  PERSONA_AGENTS,
  PERSONA_SOUL,
  PERSONA_TOOLS,
  PERSONA_USER
} from '../packages/memory-workbench/src/persona-fixtures.js';

/**
 * P16 batch 5: memory workbench — import digest (Go byte-compatible shape),
 * insert-only store with conflict, query filters and ordering, the
 * begin/finish push protocol, graph selection, health aggregation and the
 * AGFS URI guard. Runs identically against the in-memory and PostgreSQL
 * adapters.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const newUser = (): string => `u-${randomBytes(3).toString('hex')}`;

function sampleItem(id: string, overrides: Partial<MemoryWorkbenchItem> = {}): MemoryWorkbenchItem {
  return {
    id,
    occurredAt: new Date('2026-07-07T18:43:25+08:00'),
    title: `title-${id}`,
    summary: 's',
    source: 'upload',
    kind: 'memory',
    sessionId: '',
    sourcePath: '',
    rawMarkdown: '# body',
    links: [],
    pluginStatus: 'none',
    sourceChannel: '',
    attachmentCount: 0,
    trajectoryCount: 0,
    revision: 0,
    updatedAt: new Date(0),
    contentDigest: '',
    importBatchId: '',
    latestPush: null,
    ...overrides
  };
}

const EMPTY_FILTER = {
  source: '',
  kind: '',
  pluginStatus: '',
  keyword: '',
  from: null,
  to: null
};

describe('import digest (Go-compatible shape)', () => {
  it('is deterministic, sha256-prefixed and ignores bookkeeping fields', () => {
    const item = sampleItem('a');
    const digest = memoryImportDigest(item);
    expect(digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    const dirty = { ...item, pluginStatus: 'synced', revision: 9, importBatchId: 'x' };
    expect(memoryImportDigest(dirty)).toBe(digest);
    expect(memoryImportDigest(sampleItem('a', { title: 'other' }))).not.toBe(digest);
  });

  it('normalizes occurredAt to UTC and escapes HTML characters like Go', () => {
    const item = sampleItem('a', {
      occurredAt: new Date('2026-07-07T18:43:25+08:00'),
      title: 'a<b>&c'
    });
    // Go marshals UTC without fractional zeros; the digest must not depend
    // on the source timezone offset.
    const utc = sampleItem('a', {
      occurredAt: new Date('2026-07-07T10:43:25Z'),
      title: 'a<b>&c'
    });
    expect(memoryImportDigest(item)).toBe(memoryImportDigest(utc));
  });
});

describe('persona fixtures', () => {
  it('stay byte-identical to the legacy embedded files', () => {
    const dir = 'packages/memory-workbench/fixtures/persona';
    expect(PERSONA_SOUL).toBe(readFileSync(`${dir}/SOUL.md`, 'utf8'));
    expect(PERSONA_USER).toBe(readFileSync(`${dir}/USER.md`, 'utf8'));
    expect(PERSONA_AGENTS).toBe(readFileSync(`${dir}/AGENTS.md`, 'utf8'));
    expect(PERSONA_TOOLS).toBe(readFileSync(`${dir}/TOOLS.md`, 'utf8'));
  });

  it('openClaw sample yields the legacy 11 items in occurredAt-descending order', () => {
    const items = openClawSample();
    expect(items).toHaveLength(11);
    expect(items[0]!.id).toBe('openclaw:memory/memory/2026-07-07-1843-2.md');
    const kinds = items.map((item) => item.kind);
    expect(kinds.filter((kind) => kind === 'memory')).toHaveLength(5);
    expect(kinds.filter((kind) => kind === 'persona')).toHaveLength(4);
    // USER persona links back to all five session memories.
    const user = items.find((item) => item.id === 'openclaw:persona/USER.md');
    expect(user?.links).toHaveLength(5);
    expect(memoryImportAdapters().map((adapter) => adapter.id)).toEqual(['openclaw', 'upload']);
  });
});

function contractSuite(label: string, make: () => Promise<{ store: MemoryWorkbenchStore }>): void {
  describe(`memory workbench store (${label})`, () => {
    it('imports insert-only with digests and conflicts on changed content', async () => {
      const { store } = await make();
      const service = new MemoryWorkbenchService(store);
      const user = newUser();
      const saved = await service.import('t-1', user, 'upload', [sampleItem('b'), sampleItem('a')]);
      // Sorted by id, batch-stamped, revision 1.
      expect(saved.map((item) => item.id)).toEqual(['a', 'b']);
      expect(saved[0]).toMatchObject({ revision: 1, pluginStatus: 'none' });
      expect(saved[0]!.importBatchId).toMatch(/^sha256:/);
      expect(saved[0]!.contentDigest).toMatch(/^sha256:/);
      expect(saved[0]!.importBatchId).toBe(saved[1]!.importBatchId);

      // Re-importing identical content is idempotent and keeps revision.
      const again = await service.import('t-1', user, 'upload', [sampleItem('a')]);
      expect(again[0]).toMatchObject({ id: 'a', revision: 1 });

      // Changed content under the same id conflicts.
      await expect(
        service.import('t-1', user, 'upload', [sampleItem('a', { summary: 'changed' })])
      ).rejects.toMatchObject({ code: 'memory_workbench_conflict' });
    });

    it('lists with filters, keyword search and occurred_at ordering', async () => {
      const { store } = await make();
      const service = new MemoryWorkbenchService(store);
      const user = newUser();
      await service.import('t-1', user, 'upload', [
        sampleItem('one', { kind: 'memory', occurredAt: new Date('2026-07-01T00:00:00Z') }),
        sampleItem('two', {
          kind: 'session',
          occurredAt: new Date('2026-07-02T00:00:00Z'),
          rawMarkdown: 'contains KEYWORD here'
        }),
        sampleItem('three', { kind: 'persona', occurredAt: null })
      ]);
      const all = await service.query('t-1', user, EMPTY_FILTER);
      expect(all.map((item) => item.id)).toEqual(['two', 'one', 'three']);
      expect(
        (await service.query('t-1', user, { ...EMPTY_FILTER, kind: 'session' })).map((i) => i.id)
      ).toEqual(['two']);
      expect(
        (await service.query('t-1', user, { ...EMPTY_FILTER, keyword: 'keyword' })).map((i) => i.id)
      ).toEqual(['two']);
      expect(
        (
          await service.query('t-1', user, {
            ...EMPTY_FILTER,
            from: new Date('2026-07-01T12:00:00Z')
          })
        ).map((i) => i.id)
      ).toEqual(['two']);
      // from after to is invalid.
      await expect(
        service.query('t-1', user, {
          ...EMPTY_FILTER,
          from: new Date('2026-07-03T00:00:00Z'),
          to: new Date('2026-07-01T00:00:00Z')
        })
      ).rejects.toMatchObject({ code: 'memory_workbench_invalid' });
    });

    it('runs the begin/finish push protocol exactly once per item+plugin', async () => {
      const { store } = await make();
      const user = newUser();
      const pushed: string[] = [];
      const plugin: MemoryWorkbenchPlugin = {
        id: 'openviking',
        name: 'OpenViking',
        baseUrl: 'http://fake',
        health: async () => ({ ok: true }),
        sessions: async () => [],
        listDirectory: async () => ({}),
        readFile: async () => ({}),
        search: async () => [],
        push: async (_t, _u, content) => {
          pushed.push(content);
          return 'sess-1';
        }
      };
      const service = new MemoryWorkbenchService(store, [plugin]);
      await service.import('t-1', user, 'upload', [
        sampleItem('m1', { rawMarkdown: 'push me' }),
        sampleItem('p1', { kind: 'persona' })
      ]);

      const first = await service.push('t-1', user, '', ['m1', 'p1', 'missing']);
      expect(first[0]).toMatchObject({ id: 'm1', status: 'synced', sessionId: 'sess-1' });
      expect(first[0]!.attemptId).not.toBe('');
      expect(first[1]).toMatchObject({ id: 'p1', error: 'only memory items can be pushed' });
      expect(first[2]).toMatchObject({ id: 'missing', status: 'error' });
      expect(pushed).toEqual(['push me']);

      // A settled attempt is not re-invoked; the stored attempt echoes back.
      const second = await service.push('t-1', user, '', ['m1']);
      expect(second[0]).toMatchObject({ id: 'm1', status: 'synced', sessionId: 'sess-1' });
      expect(pushed).toHaveLength(1);

      const item = await service.get('t-1', user, 'm1');
      expect(item.pluginStatus).toBe('synced');
      expect(item.latestPush).toMatchObject({ pluginId: 'openviking', status: 'synced' });
      expect(item.revision).toBe(3); // import + begin + finish
    });

    it('records failed pushes as unknown and keeps the session id', async () => {
      const { store } = await make();
      const user = newUser();
      const plugin: MemoryWorkbenchPlugin = {
        id: 'openviking',
        name: 'OpenViking',
        baseUrl: 'http://fake',
        health: async () => {
          throw new Error('down');
        },
        sessions: async () => [],
        listDirectory: async () => ({}),
        readFile: async () => ({}),
        search: async () => [],
        push: async () => {
          const error = new Error('commit failed') as Error & { sessionId?: string };
          error.sessionId = 'sess-partial';
          throw error;
        }
      };
      const service = new MemoryWorkbenchService(store, [plugin]);
      await service.import('t-1', user, 'upload', [sampleItem('m1')]);
      const results = await service.push('t-1', user, '', ['m1']);
      expect(results[0]).toMatchObject({ id: 'm1', status: 'unknown', sessionId: 'sess-partial' });
      // A pending/unknown attempt is not silently re-pushed.
      const again = await service.push('t-1', user, '', ['m1']);
      expect(again[0]!.error).toContain('本次未重复推送');
    });
  });
}

contractSuite('memory', () => Promise.resolve({ store: new InMemoryMemoryWorkbenchStore() }));

describe('service validation', () => {
  it('rejects invalid imports with the legacy code', async () => {
    const service = new MemoryWorkbenchService(new InMemoryMemoryWorkbenchStore());
    await expect(service.import('t-1', 'u-1', 'upload', [])).rejects.toMatchObject({
      code: 'memory_workbench_invalid'
    });
    // Legacy lowercases the adapter id: UPLOAD resolves to the upload source.
    const upper = await service.import('t-1', 'u-1', 'UPLOAD', [sampleItem('a')]);
    expect(upper[0]!.source).toBe('upload');
    await expect(
      service.import('t-1', 'u-1', 'Bad Adapter!', [sampleItem('b')])
    ).rejects.toMatchObject({ code: 'memory_workbench_invalid' });
    await expect(
      service.import('t-1', 'u-1', 'upload', [sampleItem('a'), sampleItem('a')])
    ).rejects.toMatchObject({ code: 'memory_workbench_invalid' });
    await expect(
      service.import('t-1', 'u-1', 'upload', [sampleItem('a', { kind: 'weird' })])
    ).rejects.toMatchObject({ code: 'memory_workbench_invalid' });
    await expect(
      service.import('t-1', 'u-1', 'upload', [sampleItem('a', { title: ' ' })])
    ).rejects.toMatchObject({ code: 'memory_workbench_invalid' });
  });

  it('expands the openclaw-sample adapter when no items are supplied', async () => {
    const service = new MemoryWorkbenchService(new InMemoryMemoryWorkbenchStore());
    const saved = await service.import('t-1', 'u-1', 'openclaw-sample', []);
    expect(saved).toHaveLength(11);
    expect(saved.every((item) => item.source === 'openclaw')).toBe(true);
    expect(saved.every((item) => item.importBatchId !== '')).toBe(true);
  });

  it('selects the graph neighborhood around the center item', async () => {
    const service = new MemoryWorkbenchService(new InMemoryMemoryWorkbenchStore());
    await service.import('t-1', 'u-1', 'upload', [
      sampleItem('center', { links: [{ to: 'peer', rel: 'relates' }] }),
      sampleItem('peer', { links: [] }),
      sampleItem('far', { links: [] })
    ]);
    const full = await service.graph('t-1', 'u-1', '');
    expect(full.nodes).toHaveLength(3);
    expect(full.edges).toEqual([{ from: 'center', to: 'peer', rel: 'relates' }]);
    const focused = await service.graph('t-1', 'u-1', 'center');
    expect(focused.nodes.map((node) => node.id).sort()).toEqual(['center', 'peer']);
  });

  it('aggregates plugin health with the legacy status matrix', async () => {
    const none = await new MemoryWorkbenchService(new InMemoryMemoryWorkbenchStore()).health();
    expect(none).toMatchObject({ status: 'none', connected: false, plugins: [] });
    expect(none.adapters.map((adapter) => adapter.id)).toEqual(['openclaw', 'upload']);

    const stub = (id: string, ok: boolean): MemoryWorkbenchPlugin => ({
      id,
      name: id,
      baseUrl: '',
      health: ok ? async () => ({ up: true }) : async () => Promise.reject(new Error('down')),
      sessions: async () => [],
      listDirectory: async () => ({}),
      readFile: async () => ({}),
      search: async () => [],
      push: async () => ''
    });
    const mixed = await new MemoryWorkbenchService(new InMemoryMemoryWorkbenchStore(), [
      stub('a', true),
      stub('b', false)
    ]).health();
    expect(mixed).toMatchObject({ status: 'mixed', connected: true });
    expect(mixed.plugins[1]).toMatchObject({ id: 'b', status: 'offline', error: 'down' });
  });

  it('guards AGFS URIs to the caller namespace', () => {
    const root = 'viking://user/u-1/';
    expect(() => validateUserURI('u-1', `${root}notes/a.md`, true)).not.toThrow();
    expect(() => validateUserURI('u-1', '', false)).not.toThrow();
    expect(() => validateUserURI('u-1', '', true)).toThrow(/uri is required/);
    expect(() => validateUserURI('u-1', 'viking://user/other/x', true)).toThrow(/outside/);
    expect(() => validateUserURI('u-1', `${root}../escape`, true)).toThrow(/unsafe/);
    expect(() => validateUserURI('u-1', `${root}%zz`, true)).toThrow(/not valid/);
    expect(() => validateUserURI('u/1', `${root}x`, true)).toThrow(/not valid for AGFS/);
  });

  it('requires a configured plugin and validates search input', async () => {
    const service = new MemoryWorkbenchService(new InMemoryMemoryWorkbenchStore());
    await expect(service.sessions('t-1', 'u-1', '')).rejects.toMatchObject({
      code: 'memory_workbench_invalid'
    });
    await expect(service.search('t-1', 'u-1', '', 'bogus', 'q', 5)).rejects.toMatchObject({
      code: 'memory_workbench_invalid'
    });
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('memory workbench store (PostgreSQL)', () => {
  async function makePg(): Promise<{ store: MemoryWorkbenchStore }> {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const pool = createPool(fileConfig.database, () => {});
    cleanup.push(() => pool.end());
    await migrate(pool, resolve('migrations'), fileConfig.database.schema);
    return { store: new PgMemoryWorkbenchStore(pool) };
  }

  contractSuite('pg', makePg);
});

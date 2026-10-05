import { describe, expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import {
  InMemoryTagStore,
  InMemoryTagsAuditLog,
  MemoryTagsTransactor,
  TAG_TYPES,
  TagsError,
  TagsService,
  UnavailableTagUsageReader,
  createTagsPlugin,
  normalizeCreate,
  normalizeListQuery,
  normalizeUpdate,
  type CreateCommand,
  type Tag,
  type TagUsageReader,
  type TagUsageSnapshot,
  type TagsActor,
  type TagsAuditWriter,
  type TagsPermissionPort,
  type TagsServiceDeps
} from '@keeco/tags';

/**
 * P21a global tag domain: merge-upsert uniqueness, partial-update semantics,
 * reader projection, usage-count honesty, permission failure modes,
 * transactional audit with rollback, and the Cordis plugin lifecycle.
 */

const FIXED_NOW = new Date('2026-01-01T00:00:00Z');
const ACTOR: TagsActor = { tenantId: 'tenant-1', userId: 'user-1' };
const MANAGER: TagsActor = { tenantId: 'tenant-1', userId: 'user-1' };

const allowPort: TagsPermissionPort = { authorize: async () => 'allow' };
const denyPort: TagsPermissionPort = { authorize: async () => 'deny' };
const brokenPort: TagsPermissionPort = {
  authorize: async () => {
    throw new Error('permission backend down');
  }
};

const tag = (id: string, label: string, over: Partial<Tag> = {}): Tag => ({
  id,
  label,
  labelKey: label.trim().toLowerCase(),
  iconKey: '',
  avatarUrl: '',
  badge: '',
  colorTheme: 'system',
  colorHex: '',
  type: 'general',
  description: '',
  status: 'active',
  sortOrder: 1,
  usageCount: 0,
  createdAt: FIXED_NOW,
  updatedAt: FIXED_NOW,
  ...over
});

const createCommand = (over: Partial<CreateCommand> = {}): CreateCommand => ({
  label: 'New Tag',
  iconKey: '',
  avatarUrl: '',
  badge: '',
  colorTheme: 'system',
  colorHex: '',
  type: 'general',
  description: '',
  status: 'active',
  sortOrder: 0,
  ...over
});

interface Fixture {
  store: InMemoryTagStore;
  audit: InMemoryTagsAuditLog;
  deps: (over?: Partial<TagsServiceDeps>) => TagsServiceDeps;
}

function makeFixture(seed: readonly Tag[] = []): Fixture {
  const store = new InMemoryTagStore(
    seed,
    () => FIXED_NOW,
    (length) => new Uint8Array(length)
  );
  const audit = new InMemoryTagsAuditLog();
  const transactor = new MemoryTagsTransactor();
  const deps = (over: Partial<TagsServiceDeps> = {}): TagsServiceDeps => ({
    store,
    audit,
    transactor,
    permission: allowPort,
    usage: null,
    now: () => FIXED_NOW,
    ...over
  });
  return { store, audit, deps };
}

describe('create as legacy merge-upsert', () => {
  it('creates a new tag with a 12-char id and zero usage', async () => {
    const { deps } = makeFixture();
    const service = new TagsService(deps());
    const created = await service.create(MANAGER, createCommand({ label: 'Vision' }));
    expect(created.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(created.usageCount).toBe(0);
  });

  it('merges same-label creates case-insensitively without losing detail', async () => {
    const { deps } = makeFixture([
      tag('existing0001', 'Vision', {
        iconKey: 'eye',
        badge: 'HOT',
        colorTheme: 'violet',
        colorHex: '#7C3AED',
        type: 'feature',
        description: 'vision models',
        sortOrder: 7
      })
    ]);
    const service = new TagsService(deps());
    const merged = await service.create(
      MANAGER,
      createCommand({
        label: '  vision ', // same label key
        iconKey: '', // empty keeps existing
        badge: 'NEW', // non-empty replaces
        colorTheme: 'system', // default keeps existing
        colorHex: '', // empty keeps existing
        type: 'general', // default keeps existing
        description: '', // empty keeps existing
        status: 'disabled', // status is always taken
        sortOrder: 0 // zero keeps existing
      })
    );
    expect(merged.id).toBe('existing0001');
    expect(merged.label).toBe('vision');
    expect(merged.iconKey).toBe('eye');
    expect(merged.badge).toBe('NEW');
    expect(merged.colorTheme).toBe('violet');
    expect(merged.colorHex).toBe('#7C3AED');
    expect(merged.type).toBe('feature');
    expect(merged.description).toBe('vision models');
    expect(merged.status).toBe('disabled');
    expect(merged.sortOrder).toBe(7);
  });

  it('audits exactly one tag.create per successful create', async () => {
    const { audit, deps } = makeFixture();
    const service = new TagsService(deps());
    await service.create(MANAGER, createCommand());
    expect(audit.entries).toHaveLength(1);
    expect(audit.entries[0]).toMatchObject({ action: 'tag.create', actorUserId: MANAGER.userId });
  });
});

describe('partial update semantics', () => {
  it('distinguishes unset fields from explicit empty values', async () => {
    const { store, deps } = makeFixture([
      tag('keep00000001', 'Keep', { badge: 'KEEP', description: 'kept' })
    ]);
    const service = new TagsService(deps());
    const cleared = await service.update(MANAGER, 'keep00000001', { badge: '' });
    expect(cleared.badge).toBe('');
    expect(cleared.description).toBe('kept'); // untouched
    const untouched = await service.update(MANAGER, 'keep00000001', {});
    expect(untouched.badge).toBe('');
    expect(untouched.description).toBe('kept');
    expect(
      (
        await store.list(
          normalizeListQuery({
            page: 1,
            pageSize: 10,
            offset: 0,
            search: '',
            type: '',
            status: '',
            sort: 'sort_order',
            order: 'asc'
          })
        )
      ).total
    ).toBe(1);
  });

  it('re-keys the label and rejects a collision with another tag', async () => {
    const { deps } = makeFixture([tag('aaaaaaaaaaaa', 'Alpha'), tag('bbbbbbbbbbbb', 'Beta')]);
    const service = new TagsService(deps());
    const renamed = await service.update(MANAGER, 'aaaaaaaaaaaa', { label: 'Gamma' });
    expect(renamed.label).toBe('Gamma');
    expect(renamed.labelKey).toBe('gamma');
    // Renaming Beta onto Gamma's key collides.
    await expect(service.update(MANAGER, 'bbbbbbbbbbbb', { label: 'gamma' })).rejects.toMatchObject(
      {
        kind: 'conflict',
        code: 'tag_conflict'
      }
    );
    // Re-setting its own label (same key, same row) is fine.
    await expect(
      service.update(MANAGER, 'aaaaaaaaaaaa', { label: 'GAMMA' })
    ).resolves.toMatchObject({
      label: 'GAMMA'
    });
  });

  it('answers tag_not_found for unknown ids', async () => {
    const service = new TagsService(makeFixture().deps());
    await expect(service.update(MANAGER, 'missing00000', {})).rejects.toMatchObject({
      kind: 'not_found',
      code: 'tag_not_found'
    });
    await expect(service.delete(MANAGER, 'missing00000')).rejects.toMatchObject({
      code: 'tag_not_found'
    });
  });
});

describe('list and reader projection', () => {
  const seeds = [
    tag('aaaaaaaaaaaa', 'Alpha', { sortOrder: 1, usageCount: 3 }),
    tag('bbbbbbbbbbbb', 'Beta', { sortOrder: 2, status: 'disabled' }),
    tag('cccccccccccc', 'Gamma', { sortOrder: 3, type: 'feature' })
  ];

  it('filters, sorts and paginates with legacy normalization', async () => {
    const service = new TagsService(makeFixture(seeds).deps());
    const page = await service.list(ACTOR, {
      page: 1,
      pageSize: 10,
      offset: 0,
      search: '',
      type: '',
      status: '',
      sort: 'label',
      order: 'desc'
    });
    expect(page.items.map((entry) => entry.label)).toEqual(['Gamma', 'Beta', 'Alpha']);
    // 'a' matches every seed label (alpha, beta, gamma) — the legacy ILIKE set.
    const filtered = await service.list(ACTOR, {
      page: 1,
      pageSize: 2,
      offset: 0,
      search: 'a',
      type: '',
      status: '',
      sort: 'sort_order',
      order: 'asc'
    });
    expect(filtered.total).toBe(3);
    expect(filtered.items).toHaveLength(2);
    const byType = await service.list(ACTOR, {
      page: 1,
      pageSize: 10,
      offset: 0,
      search: '',
      type: 'feature',
      status: '',
      sort: 'sort_order',
      order: 'asc'
    });
    expect(byType.items.map((entry) => entry.label)).toEqual(['Gamma']);
  });

  it('listByLabels returns active tags only, deduplicated case-insensitively', async () => {
    const service = new TagsService(makeFixture(seeds).deps());
    const found = await service.listByLabels(['alpha', 'ALPHA', 'beta', 'ghost']);
    expect(found.map((entry) => entry.label)).toEqual(['Alpha']);
    expect(await service.listByLabels([])).toEqual([]);
  });

  it('normalizes query bounds and rejects unknown sorts to defaults', () => {
    const clean = normalizeListQuery({
      page: 0,
      pageSize: 500,
      offset: 999,
      search: '  x ',
      type: 'nonsense',
      status: 'wrong',
      sort: 'bogus' as never,
      order: 'sideways' as never
    });
    expect(clean).toMatchObject({
      page: 1,
      pageSize: 100,
      offset: 0,
      search: 'x',
      type: '',
      status: '',
      sort: 'sort_order',
      order: 'asc'
    });
  });
});

describe('usage-count honesty', () => {
  class CountingUsageReader implements TagUsageReader {
    calls = 0;
    readonly lastLabels: string[][] = [];

    constructor(
      private readonly counts: ReadonlyMap<string, number>,
      private readonly unavailable: readonly ('models' | 'agents')[] = []
    ) {}

    async usageByLabels(labels: readonly string[]): Promise<TagUsageSnapshot> {
      this.calls += 1;
      this.lastLabels.push([...labels]);
      const hits = new Map<string, number>();
      for (const label of labels) {
        const count = this.counts.get(label.trim().toLowerCase());
        if (count !== undefined) hits.set(label, count);
      }
      return { counts: hits, sources: ['models'], unavailable: this.unavailable };
    }
  }

  const seeds = [tag('aaaaaaaaaaaa', 'Alpha'), tag('bbbbbbbbbbbb', 'Beta')];

  it('maps counts by exact label in ONE aggregate read per page', async () => {
    const reader = new CountingUsageReader(new Map([['alpha', 4]]));
    const service = new TagsService(makeFixture(seeds).deps({ usage: reader }));
    const page = await service.list(ACTOR, {
      page: 1,
      pageSize: 10,
      offset: 0,
      search: '',
      type: '',
      status: '',
      sort: 'sort_order',
      order: 'asc'
    });
    expect(reader.calls).toBe(1);
    expect(page.usageUnavailable).toBeUndefined();
    expect(page.items.map((entry) => [entry.label, entry.usageCount])).toEqual([
      ['Alpha', 4],
      ['Beta', 0] // requested from the reader and genuinely absent
    ]);
  });

  it('discloses unreadable sources instead of presenting them as zero', async () => {
    const reader = new CountingUsageReader(new Map([['alpha', 2]]), ['agents']);
    const { deps } = makeFixture(seeds);
    const partial = new TagsService(deps({ usage: reader }));
    const page = await partial.list(ACTOR, {
      page: 1,
      pageSize: 10,
      offset: 0,
      search: '',
      type: '',
      status: '',
      sort: 'sort_order',
      order: 'asc'
    });
    expect(page.usageUnavailable).toEqual(['agents']);

    const none = new TagsService(makeFixture(seeds).deps());
    const unwired = await none.list(ACTOR, {
      page: 1,
      pageSize: 10,
      offset: 0,
      search: '',
      type: '',
      status: '',
      sort: 'sort_order',
      order: 'asc'
    });
    expect(unwired.usageUnavailable).toEqual(['models', 'agents']);
  });

  it('UnavailableTagUsageReader reports its sources explicitly', async () => {
    const snapshot = await new UnavailableTagUsageReader(['agents']).usageByLabels();
    expect(snapshot).toEqual({ counts: new Map(), sources: [], unavailable: ['agents'] });
  });
});

describe('authorization failure modes', () => {
  const query = {
    page: 1,
    pageSize: 10,
    offset: 0,
    search: '',
    type: '',
    status: '',
    sort: 'sort_order',
    order: 'asc'
  } as const;

  it('answers 401 for anonymous callers and missing tenant context', async () => {
    const service = new TagsService(makeFixture().deps());
    await expect(service.list({ tenantId: '', userId: '' }, query)).rejects.toMatchObject({
      kind: 'unauthenticated',
      code: 'authentication_required'
    });
    await expect(service.list({ tenantId: '', userId: 'u' }, query)).rejects.toMatchObject({
      code: 'tenant_context_required'
    });
    await expect(
      service.create({ tenantId: 't', userId: '' }, createCommand())
    ).rejects.toMatchObject({ code: 'authentication_required' });
  });

  it('answers 403 when the port denies, even for another permission holder', async () => {
    const service = new TagsService(makeFixture().deps({ permission: denyPort }));
    await expect(service.list(ACTOR, query)).rejects.toMatchObject({
      kind: 'forbidden',
      code: 'platform_catalog_permission_required'
    });
    await expect(service.delete(MANAGER, 'x')).rejects.toMatchObject({
      code: 'platform_catalog_permission_required'
    });
  });

  it('answers 503 when the port throws or is unwired (never allow)', async () => {
    const broken = new TagsService(makeFixture().deps({ permission: brokenPort }));
    await expect(broken.list(ACTOR, query)).rejects.toMatchObject({
      kind: 'unavailable',
      code: 'tags_permission_unavailable'
    });
    const unwired = new TagsService(makeFixture().deps({ permission: null }));
    await expect(unwired.delete(MANAGER, 'x')).rejects.toMatchObject({
      code: 'tags_permission_unavailable'
    });
  });
});

describe('transactional audit with rollback', () => {
  class FailingAudit implements TagsAuditWriter {
    async record(): Promise<void> {
      throw new Error('audit write failed');
    }
  }

  it('rolls back create/update/delete when the audit record fails', async () => {
    const { store, audit, deps } = makeFixture([tag('aaaaaaaaaaaa', 'Alpha', { badge: 'A' })]);
    const failing = new TagsService(deps({ audit: new FailingAudit() }));
    await expect(failing.create(MANAGER, createCommand())).rejects.toThrow('audit write failed');
    await expect(failing.update(MANAGER, 'aaaaaaaaaaaa', { badge: 'B' })).rejects.toThrow(
      'audit write failed'
    );
    await expect(failing.delete(MANAGER, 'aaaaaaaaaaaa')).rejects.toThrow('audit write failed');

    const page = await store.list(
      normalizeListQuery({
        page: 1,
        pageSize: 10,
        offset: 0,
        search: '',
        type: '',
        status: '',
        sort: 'sort_order',
        order: 'asc'
      })
    );
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({ label: 'Alpha', badge: 'A' });
    expect(audit.entries).toHaveLength(0);
  });

  it('readers never observe a staged write before commit', async () => {
    const { store, deps } = makeFixture([tag('aaaaaaaaaaaa', 'Alpha')]);
    let seen: string[] | undefined;
    const observing: TagsAuditWriter = {
      record: async () => {
        seen = (
          await store.list(
            normalizeListQuery({
              page: 1,
              pageSize: 10,
              offset: 0,
              search: '',
              type: '',
              status: '',
              sort: 'sort_order',
              order: 'asc'
            })
          )
        ).items.map((entry) => entry.label);
        throw new Error('audit write failed');
      }
    };
    const service = new TagsService(deps({ audit: observing }));
    await expect(service.create(MANAGER, createCommand({ label: 'Staged' }))).rejects.toThrow(
      'audit write failed'
    );
    expect(seen).toEqual(['Alpha']);
  });

  it('refuses mutations without a transactor or audit writer, before any side effect', async () => {
    const { store, audit, deps } = makeFixture([tag('aaaaaaaaaaaa', 'Alpha')]);
    const noTransactor = new TagsService(deps({ transactor: null }));
    const noAudit = new TagsService(deps({ audit: null }));
    for (const service of [noTransactor, noAudit]) {
      await expect(service.create(MANAGER, createCommand())).rejects.toMatchObject({
        kind: 'unavailable'
      });
      await expect(service.update(MANAGER, 'aaaaaaaaaaaa', {})).rejects.toMatchObject({
        kind: 'unavailable'
      });
      await expect(service.delete(MANAGER, 'aaaaaaaaaaaa')).rejects.toMatchObject({
        kind: 'unavailable'
      });
    }
    expect(audit.entries).toHaveLength(0);
    const page = await store.list(
      normalizeListQuery({
        page: 1,
        pageSize: 10,
        offset: 0,
        search: '',
        type: '',
        status: '',
        sort: 'sort_order',
        order: 'asc'
      })
    );
    expect(page.total).toBe(1);
  });

  it('still serves reads (list, listByLabels) with the audit writer absent', async () => {
    const { deps } = makeFixture([tag('aaaaaaaaaaaa', 'Alpha')]);
    const service = new TagsService(deps({ audit: null }));
    expect(
      (
        await service.list(ACTOR, {
          page: 1,
          pageSize: 10,
          offset: 0,
          search: '',
          type: '',
          status: '',
          sort: 'sort_order',
          order: 'asc'
        })
      ).total
    ).toBe(1);
    expect((await service.listByLabels(['alpha'])).length).toBe(1);
  });
});

describe('official Cordis plugin lifecycle', () => {
  it('exposes the service on the context and serves work', async () => {
    const { deps } = makeFixture([tag('aaaaaaaaaaaa', 'Alpha')]);
    const ctx = new Context();
    const fiber = ctx.plugin(createTagsPlugin(deps()), {});
    await fiber;
    try {
      expect((await ctx.tags.tags.listByLabels(['alpha'])).map((entry) => entry.label)).toEqual([
        'Alpha'
      ]);
    } finally {
      await fiber.dispose();
    }
  });

  it('dispose waits for in-flight calls: gate closes at once, disposal drains', async () => {
    const { store, deps } = makeFixture([tag('aaaaaaaaaaaa', 'Alpha')]);
    let releaseAudit: (() => void) | undefined;
    const gatedAudit: TagsAuditWriter = {
      record: async () => {
        await new Promise<void>((resolve) => {
          releaseAudit = resolve;
        });
      }
    };
    const ctx = new Context();
    const fiber = ctx.plugin(createTagsPlugin(deps({ audit: gatedAudit })), {});
    await fiber;
    const service = ctx.tags.tags;
    const inFlight = service.update(MANAGER, 'aaaaaaaaaaaa', { badge: 'B' });
    // Let the chain reach the gated audit record before closing.
    await new Promise((resolve) => setImmediate(resolve));
    expect(releaseAudit).toBeDefined();

    const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
    const disposing = fiber.dispose();
    // The gate closes during disposal…
    for (let turn = 0; turn < 20 && !service.closed; turn += 1) await tick();
    expect(service.closed).toBe(true);
    // …but disposal itself must NOT settle while an admitted write is still
    // in flight — this is exactly what a pool owner closing underneath the
    // plugin would race against.
    let settled = false;
    void disposing.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );
    for (let turn = 0; turn < 5; turn += 1) await tick();
    expect(settled).toBe(false);

    releaseAudit!();
    await disposing;
    // The admitted call converged and committed, audit and all.
    await expect(inFlight).resolves.toMatchObject({ badge: 'B' });
    expect((await store.listByLabelKeys(['alpha']))[0]?.badge).toBe('B');
    // New calls reject.
    await expect(service.listByLabels(['alpha'])).rejects.toMatchObject({
      kind: 'unavailable',
      code: 'tags_unavailable'
    });
  });
});

describe('command normalization', () => {
  it('create: trims, defaults, and validates', () => {
    expect(
      normalizeCreate(createCommand({ label: '  X ', colorHex: '#7C3AED', type: 'hot' }))
    ).toMatchObject({ label: 'X', colorHex: '#7C3AED', type: 'hot', status: 'active' });
    expect(() => normalizeCreate(createCommand({ label: '' }))).toThrowError(TagsError);
    expect(() => normalizeCreate(createCommand({ colorHex: 'purple' }))).toThrowError(TagsError);
    expect(() => normalizeCreate(createCommand({ type: 'nope' }))).toThrowError(TagsError);
    expect(() => normalizeCreate(createCommand({ status: 'banned' }))).toThrowError(TagsError);
  });

  it('update: empty strings reset defaults like the legacy bind', () => {
    expect(normalizeUpdate({ colorTheme: ' ', type: '', status: '' })).toEqual({
      colorTheme: 'system',
      type: 'general',
      status: 'active'
    });
    expect(() => normalizeUpdate({ label: '' })).toThrowError(TagsError);
    expect(normalizeUpdate({ sortOrder: -1 })).toEqual({ sortOrder: -1 }); // passed through like the legacy bind
  });

  it('carries the ten legacy tag types', () => {
    expect(TAG_TYPES).toHaveLength(10);
    expect(TAG_TYPES).toContain('official');
  });
});

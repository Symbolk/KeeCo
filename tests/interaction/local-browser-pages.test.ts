import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import type { RunRecord } from '@keeco/agent-runtime';
import { InMemoryInteractionStore, ResourceManager } from '@keeco/interaction-runtime';
import { openLocalBrowserPages } from '../../apps/api/src/local-browser-pages.js';
import { DeterministicProvider } from './helpers/deterministic.js';
import { makeSpec, testScope } from './helpers/fixtures.js';

it('binds restart to the original run and coalesces two windows restoring its ended page', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-browser-pages-'));
  const db = await SqliteDatabase.open(join(root, 'pages.db'));
  try {
    const store = new InMemoryInteractionStore(),
      manager = new ResourceManager({ store, provider: new DeterministicProvider() });
    const owner = newEntityId(),
      sessionId = newEntityId(),
      runId = newEntityId(),
      url = 'https://example.test/news';
    const run = {
      id: runId,
      status: 'running',
      input: { sessionContext: { sessionId } }
    } as RunRecord;
    const pages = await openLocalBrowserPages(db, store, {
      getRun: async (id) => (id === runId ? run : null)
    });
    let associationTime = Date.now();
    const create = async () => {
      const result = await manager.provision({
        scope: testScope(),
        ownerSubjectId: owner,
        exclusivityKey: null,
        spec: makeSpec()
      });
      if (result.status !== 'ready') throw Error('test resource unavailable');
      await store.associateSessionResource({
        sessionId,
        ownerSubjectId: owner,
        resourceId: result.resource.id,
        now: new Date(++associationTime)
      });
      return result.resource;
    };
    const old = await create();
    await pages.record(old.id, runId, url);
    await pages.interrupted(old, runId);
    await store.transitionResource(
      old.id,
      old.version,
      { status: 'unavailable', statusReason: 'local_host_restarted' },
      new Date()
    );
    expect(await pages.presentation(old.id)).toMatchObject({ recovery: 'opening', url });
    const open = vi.fn(async (_old: string, address: string) => {
      const resource = await create();
      await pages.record(resource.id, runId, address);
      return true;
    });
    await pages.restore(newEntityId(), open);
    expect(open).not.toHaveBeenCalled();
    await Promise.all([pages.restore(runId, open), pages.restore(runId, open)]);
    expect(open).toHaveBeenCalledExactlyOnceWith(old.id, url);
    const [live] = await store.listSessionResources({ sessionId, ownerSubjectId: owner });
    expect(await pages.presentation(live!.id)).toMatchObject({ replacesResourceId: old.id, url });
    run.status = 'succeeded';
    await pages.interrupted(live!, runId);
    await store.transitionResource(
      live!.id,
      live!.version,
      { status: 'unavailable', statusReason: 'local_host_restarted' },
      new Date()
    );
    await pages.restore(runId, open);
    expect(open).toHaveBeenCalledTimes(1);
    expect(await pages.presentation(live!.id)).toMatchObject({ url, recovery: 'available' });
    const launch = vi.fn(async (_url: string) => ({ resourceId: (await create()).id }));
    const cached = 'https://example.test/stale';
    await expect(
      pages.manual(live!.id, newEntityId(), sessionId, cached, launch, true)
    ).rejects.toMatchObject({ code: 'resource_not_found' });
    const [a, b] = await Promise.all([
      pages.manual(live!.id, owner, sessionId, cached, launch, true),
      pages.manual(live!.id, owner, sessionId, cached, launch, true)
    ]);
    expect(launch).toHaveBeenCalledExactlyOnceWith(url);
    expect(a.resourceId).toBe(b.resourceId);
    const current = (await store.getResource(a.resourceId))!;
    await expect(
      pages.manual(current.id, owner, sessionId, cached, launch, true)
    ).rejects.toMatchObject({ code: 'view_not_negotiable' });
    await store.transitionResource(
      current.id,
      current.version,
      { status: 'unavailable', statusReason: 'local_host_restarted' },
      new Date()
    );
    const previous = await pages.manual(live!.id, owner, sessionId, cached, launch, true);
    expect(previous).toMatchObject({ resourceId: current.id, url });
    expect(launch).toHaveBeenCalledTimes(1);
    const leaf = await pages.manual(current.id, owner, sessionId, cached, launch, true);
    expect(leaf.resourceId).not.toBe(current.id);
    expect(launch).toHaveBeenLastCalledWith(url);
    const closed = await create();
    await store.transitionResource(
      closed.id,
      closed.version,
      { status: 'closed', statusReason: 'user_stop' },
      new Date()
    );
    expect(await pages.presentation(closed.id)).not.toHaveProperty('recovery');
    await expect(
      pages.manual(closed.id, owner, sessionId, cached, launch, true)
    ).rejects.toMatchObject({ code: 'view_not_negotiable' });
    expect(launch).toHaveBeenCalledTimes(2);

    run.status = 'running';
    const interrupted = await create();
    await pages.record(interrupted.id, runId, url);
    await pages.interrupted(interrupted, runId);
    await store.transitionResource(
      interrupted.id,
      interrupted.version,
      { status: 'unavailable', statusReason: 'local_host_restarted' },
      new Date()
    );
    const replacementId = newEntityId();
    await pages.restore(runId, async () => {
      // The original run ends while the fresh browser.open awaits its approval.
      run.status = 'canceled';
      await pages.record(replacementId, runId, url);
      return true;
    });
    expect(await pages.presentation(replacementId)).toEqual({});
    expect(await pages.presentation(interrupted.id)).toMatchObject({ recovery: 'failed' });
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});

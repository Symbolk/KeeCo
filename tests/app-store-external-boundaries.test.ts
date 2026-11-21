import { itWithExternalScanner as test } from './helpers/real-external-scanner.js';
import { expect, it } from 'vitest';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { newEntityId } from '@keeco/ids';
import { ExternalPublicationService, publicationBinding } from '@keeco/plugin-platform/resources';
import { externalWorld } from './helpers/external-publication-world.js';

test('blocks actual secret leakage and never stores plaintext or publishes a failed package', async () => {
  const w = await externalWorld();
  try {
    const token = ['ghp_', 'aB3dE6gH9jK2mN5pQ8sT1vW4xY7zA0bC3dE6'].join('');
    const queued = await w.service.submit(w.actor, w.input(`Token: ${token}`));
    await w.service.runOnce();
    const done = await w.service.detail(w.owner, queued.id);
    expect(done.status).toBe('blocked');
    expect(done.scan?.status).toBe('failed');
    expect(JSON.stringify(done)).not.toContain(token);
    expect(done.scan?.findings.some((f) => f.check === 'secrets')).toBe(true);
    expect(
      (await w.catalog.listItems(w.owner, 'skill')).every((i) => i.head.versionId === null)
    ).toBe(true);
    const job = await w.state.get(queued.id);
    for (const row of await w.artifacts.list(job!.definition.artifactPartitionId)) {
      const bytes = await readFile(join(w.root, 'bytes', row.blobKey!));
      expect(bytes.toString()).not.toContain(token);
      expect(bytes.toString()).not.toContain('Summarize');
    }
  } finally {
    await w.close();
  }
}, 60000);

it('preserves source privacy on missing key and resumes the same logical intake with a working key', async () => {
  const w = await externalWorld();
  const unavailable = new ExternalPublicationService(w.catalog, w.state, w.artifacts, undefined, {
    authorize: async () => true
  });
  try {
    await expect(unavailable.submit(w.actor, w.input())).rejects.toMatchObject({
      code: 'app_store_unavailable'
    });
    const pending = (await w.service.list(w.owner))[0]!;
    expect(pending.status).toBe('awaiting-upload');
    expect(pending.retainedFiles).toBe(0);
    const resumed = await w.service.submit(w.actor, w.input());
    expect(resumed.id).toBe(pending.id);
    expect(resumed.retainedFiles).toBe(2);
  } finally {
    await unavailable.dispose();
    await w.close();
  }
});

it('fences cancellation and expired claims without accepting late writes or creating new heads', async () => {
  const w = await externalWorld();
  try {
    const queued = await w.service.submit(w.actor, w.input());
    const first = await w.state.claim();
    expect(first).not.toBeNull();
    await w.state.change(queued.id, (j) => {
      j.state.leaseUntil = Date.now() - 1;
    });
    const second = await w.state.claim();
    expect(second!.state.generation).toBeGreaterThan(first!.state.generation);
    await expect(
      w.state.guard(first!, () =>
        w.catalog.createItem(w.owner, {
          kind: 'skill',
          name: 'Stale',
          summary: '',
          publisherName: 'x',
          visibility: 'owner'
        })
      )
    ).rejects.toThrow();
    await w.service.control(w.owner, queued.id, 'cancel');
    await expect(
      w.state.guard(second!, () =>
        w.catalog.createItem(w.owner, {
          kind: 'skill',
          name: 'Cancelled',
          summary: '',
          publisherName: 'x',
          visibility: 'owner'
        })
      )
    ).rejects.toThrow();
    expect(await w.catalog.listItems(w.owner, 'skill')).toEqual([]);
  } finally {
    await w.close();
  }
});

test('blocks expired acquisition, rescans immutable bytes without changing a withdrawn head, and invalidates deleted retained artifacts', async () => {
  const w = await externalWorld();
  try {
    const queued = await w.service.submit(w.actor, w.input());
    await w.service.runOnce();
    const done = await w.service.detail(w.owner, queued.id);
    expect(done.status, JSON.stringify(done)).toBe('published');
    const c = done.components[0]!,
      binding = await publicationBinding(w.catalog, w.owner, c.itemId!, c.versionId!);
    w.setNow(Date.now() + 8 * 86400000);
    expect(await w.service.source.verify(binding)).toBeNull();
    const item = (await w.catalog.getItem(w.owner, c.itemId!))!;
    await w.catalog.withdraw(w.owner, item.id, item.head.revision);
    const withdrawn = (await w.catalog.getItem(w.owner, item.id))!.head;
    w.setNow(Date.now());
    await w.service.control(w.owner, done.id, 'rescan');
    await w.service.runOnce();
    w.setNow(Date.now());
    expect((await w.catalog.getItem(w.owner, item.id))!.head).toEqual(withdrawn);
    expect(await w.service.source.verify(binding)).not.toBeNull();
    const job = (await w.state.get(done.id))!,
      file = (await w.state.files(done.id))[0]!;
    const artifact = await w.artifacts.get(job.definition.artifactPartitionId, file.artifactId);
    await w.artifacts.remove(job.definition.artifactPartitionId, file.artifactId);
    await w.artifacts.collectGarbage();
    expect((await readFile(join(w.root, 'bytes', artifact.blobKey!))).length).toBeGreaterThan(0);
    await expect(
      w.service.source.revalidate(w.owner, [{ itemId: item.id, versionId: c.versionId! }])
    ).rejects.toMatchObject({ code: 'app_store_admission_denied' });
  } finally {
    await w.close();
  }
}, 60000);

test('does not reuse an old passed result when a requested rescan has no engine', async () => {
  const w = await externalWorld();
  let missing: ExternalPublicationService | undefined;
  try {
    const queued = await w.service.submit(w.actor, w.input());
    await w.service.runOnce();
    const done = await w.service.detail(w.owner, queued.id);
    expect(done.status).toBe('published');
    missing = new ExternalPublicationService(w.catalog, w.state, w.artifacts, undefined, {
      cipher: w.cipher,
      authorize: async () => true
    });
    await missing.control(w.owner, done.id, 'rescan');
    await missing.runOnce();
    expect((await missing.detail(w.owner, done.id)).scan?.status).toBe('unavailable');
    const c = done.components[0]!;
    await expect(
      missing.source.revalidate(w.owner, [{ itemId: c.itemId!, versionId: c.versionId! }])
    ).rejects.toMatchObject({ code: 'app_store_admission_denied' });
  } finally {
    await missing?.dispose();
    await w.close();
  }
}, 60000);

test('binds multi-skill components to the complete package and retries only unfinished fenced publication', async () => {
  const w = await externalWorld();
  try {
    const input = w.input();
    input.files.push({
      path: 'skills/second/SKILL.md',
      content: Buffer.from(
        '---\nname: second\ndescription: Summarize text\n---\nSummarize the text.\n'
      )
    });
    input.components.push({
      ...input.components[0]!,
      entryPath: 'skills/second/SKILL.md',
      name: 'Second'
    });
    const queued = await w.service.submit(w.actor, input);
    await w.db!.query(
      "CREATE TRIGGER reject_second_external BEFORE INSERT ON plugin_resource_publication_admissions WHEN (SELECT name FROM plugin_resource_items WHERE id=NEW.item_id)='Second' BEGIN SELECT RAISE(ABORT,'isolated_admission_failure'); END"
    );
    await w.service.runOnce();
    const partial = await w.service.detail(w.owner, queued.id);
    expect(partial.status, JSON.stringify(partial)).toBe('partial');
    expect(partial.components.map((c) => c.status)).toEqual(['published', 'blocked']);
    const first = (await w.catalog.getItem(w.owner, partial.components[0]!.itemId!))!;
    await w.db!.query('DROP TRIGGER reject_second_external');
    await w.service.control(w.owner, queued.id, 'retry');
    await w.service.runOnce();
    const done = await w.service.detail(w.owner, queued.id);
    expect(done.status).toBe('published');
    expect((await w.catalog.getItem(w.owner, first.id))!.head).toEqual(first.head);
    for (const c of done.components) {
      const mapped = await w.catalog.getSource(w.owner, c.itemId!, c.versionId!);
      expect(JSON.parse(mapped!.artifact).inventoryDigest).toBe(done.scan!.inventoryDigest);
    }
  } finally {
    await w.close();
  }
}, 60000);

test('authenticates ciphertext and preserves source class history after withdrawal', async () => {
  const w = await externalWorld();
  try {
    const queued = await w.service.submit(w.actor, w.input());
    await w.service.runOnce();
    const done = await w.service.detail(w.owner, queued.id);
    expect(done.status).toBe('published');
    const c = done.components[0]!,
      item = (await w.catalog.getItem(w.owner, c.itemId!))!,
      mapped = (await w.catalog.getSource(w.owner, c.itemId!, c.versionId!))!;
    await w.catalog.withdraw(w.owner, item.id, item.head.revision);
    const { itemId: _, versionId: __, ...source } = mapped;
    await expect(
      w.catalog.reserveSource(w.owner, {
        ...source,
        schemaVersion: 2,
        sourceClass: 'developer-tool',
        revision: newEntityId(),
        predecessor: null,
        publicationHead: { versionId: null, revision: item.head.revision + 1 },
        version: { ...source.version, label: 'cross-class' }
      })
    ).rejects.toMatchObject({ code: 'app_store_source_drift' });
    const job = (await w.state.get(done.id))!,
      file = (await w.state.files(done.id))[0]!,
      artifact = await w.artifacts.get(job.definition.artifactPartitionId, file.artifactId);
    await writeFile(join(w.root, 'bytes', artifact.blobKey!), Buffer.alloc(artifact.sizeBytes, 65));
    await expect(
      w.service.source.revalidate(w.owner, [{ itemId: item.id, versionId: c.versionId! }])
    ).rejects.toMatchObject({ code: 'app_store_admission_denied' });
  } finally {
    await w.close();
  }
}, 60000);

it('recovers an uploaded ciphertext after the reference write fails and keeps the same artifact receipt', async () => {
  const w = await externalWorld();
  try {
    const original = w.state.bindFile.bind(w.state);
    let failed = false;
    w.state.bindFile = async (...args) => {
      if (!failed) {
        failed = true;
        throw new Error('isolated-reference-failure');
      }
      return original(...args);
    };
    await expect(w.service.submit(w.actor, w.input())).rejects.toMatchObject({
      code: 'app_store_unavailable'
    });
    const pending = (await w.service.list(w.owner))[0]!,
      job = (await w.state.get(pending.id))!;
    const before = await w.artifacts.list(job.definition.artifactPartitionId);
    expect(before).toHaveLength(1);
    w.state.bindFile = original;
    const resumed = await w.service.submit(w.actor, w.input());
    expect(resumed.id).toBe(pending.id);
    const refs = await w.state.files(pending.id);
    expect(refs.map((f) => f.artifactId)).toContain(before[0]!.id);
    expect(await w.artifacts.list(job.definition.artifactPartitionId)).toHaveLength(2);
  } finally {
    await w.close();
  }
});

it('creates a stable shared owner partition under concurrent first intake and blocks stale upload references', async () => {
  const w = await externalWorld();
  try {
    const results = await Promise.all([
      w.service.submit(w.actor, w.input()),
      w.service.submit(w.actor, { ...w.input(), idempotencyKey: 'parallel-other' })
    ]);
    const jobs = await Promise.all(results.map((r) => w.state.get(r.id)));
    expect(jobs[0]!.definition.artifactPartitionId).toBe(jobs[1]!.definition.artifactPartitionId);
    expect(jobs[0]!.definition.sourceId).not.toBe(jobs[1]!.definition.sourceId);
    const stale = {
      ...jobs[0]!,
      state: { ...jobs[0]!.state, generation: jobs[0]!.state.generation - 1 }
    };
    await expect(
      w.state.bindFile(stale, (await w.state.files(stale.definition.id))[0]!.upload, newEntityId())
    ).rejects.toThrow();
  } finally {
    await w.close();
  }
});

test('retires fenced interrupted encrypted uploads before they exhaust artifact owner slots and cleans late completions', async () => {
  const w = await externalWorld();
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const pending: Promise<unknown>[] = [];
  try {
    const original = w.blobs.putStaging.bind(w.blobs);
    let count = 0;
    w.blobs.putStaging = async (...args) => {
      if (++count <= 4) await gate;
      return original(...args);
    };
    let id = '';
    for (let generation = 1; generation <= 4; generation++) {
      pending.push(w.service.submit(w.actor, w.input()).catch((error) => error));
      for (let i = 0; i < 100 && count < generation; i++)
        await new Promise((r) => setTimeout(r, 10));
      expect(count).toBe(generation);
      id = (await w.service.list(w.owner))[0]!.id;
      await w.state.change(id, (j) => {
        j.state.leaseUntil = Date.now() - 1;
      });
    }
    const resumed = await w.service.submit(w.actor, w.input());
    expect(resumed.id).toBe(id);
    expect(resumed.status).toBe('queued');
    release();
    await Promise.all(pending);
    await w.service.runOnce();
    const job = (await w.state.get(id))!;
    expect(
      (await w.artifacts.list(job.definition.artifactPartitionId)).filter(
        (r) => r.status === 'available'
      )
    ).toHaveLength(2);
    expect((await w.service.detail(w.owner, id)).status).toBe('published');
  } finally {
    release();
    await Promise.allSettled(pending);
    await w.close();
  }
}, 60000);

test('disposal aborts the real scan, fences pending completion and leaves durable work recoverable', async () => {
  const w = await externalWorld();
  let resumed: ExternalPublicationService | undefined;
  try {
    const queued = await w.service.submit(w.actor, w.input());
    const running = w.service.runOnce();
    for (let i = 0; i < 200 && (await w.state.get(queued.id))!.state.status !== 'scanning'; i++)
      await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 100));
    await w.service.dispose();
    await running;
    await expect(w.service.source.revalidate(w.owner, [])).rejects.toMatchObject({
      code: 'app_store_unavailable'
    });
    const interrupted = (await w.state.get(queued.id))!;
    expect(interrupted.state.status).toBe('queued');
    expect(
      (await w.catalog.listItems(w.owner, 'skill')).every((i) => i.head.versionId === null)
    ).toBe(true);
    await expect(w.service.detail(w.owner, queued.id)).rejects.toMatchObject({
      code: 'app_store_unavailable'
    });
    const { ExternalContentScanner } = await import('@keeco/plugin-platform/resources');
    const { resolve } = await import('node:path');
    resumed = new ExternalPublicationService(
      w.catalog,
      w.state,
      w.artifacts,
      new ExternalContentScanner({
        toolDirectory: resolve('.local/app-store-scanner/tools'),
        tempDirectory: w.root
      }),
      { cipher: w.cipher, authorize: async () => true }
    );
    await resumed.runOnce();
    expect((await resumed.detail(w.owner, queued.id)).status).toBe('published');
  } finally {
    await resumed?.dispose();
    await w.close();
  }
}, 60000);

test('never refits an old intent to a withdrawn head and permits an explicitly new fenced candidate', async () => {
  const w = await externalWorld();
  try {
    const first = await w.service.submit(w.actor, w.input());
    await w.service.runOnce();
    const initial = await w.service.detail(w.owner, first.id);
    expect(initial.status).toBe('published');
    const input = {
      ...w.input(),
      idempotencyKey: 'pending-head-race',
      sourceId: initial.sourceId,
      components: w.input().components.map((c) => ({ ...c, label: '2.0.0' }))
    };
    const pending = await w.service.submit(w.actor, input);
    const item = (await w.catalog.getItem(w.owner, initial.components[0]!.itemId!))!;
    await w.catalog.withdraw(w.owner, item.id, item.head.revision);
    await w.service.runOnce();
    expect((await w.service.detail(w.owner, pending.id)).status).toBe('blocked');
    expect((await w.catalog.getItem(w.owner, item.id))!.head.versionId).toBeNull();
    await w.service.control(w.owner, pending.id, 'retry');
    await w.service.runOnce();
    expect((await w.catalog.getItem(w.owner, item.id))!.head.versionId).toBeNull();
    const explicit = await w.service.submit(w.actor, {
      ...input,
      idempotencyKey: 'fresh-head-intent',
      components: input.components.map((c) => ({ ...c, label: '3.0.0' }))
    });
    await w.service.runOnce();
    expect((await w.service.detail(w.owner, explicit.id)).status).toBe('published');
    expect((await w.catalog.getItem(w.owner, item.id))!.head.versionId).not.toBeNull();
  } finally {
    await w.close();
  }
}, 90000);

it('returns a resumable server marker when the caller omitted an idempotency key', async () => {
  const w = await externalWorld();
  try {
    const { idempotencyKey: _, ...input } = w.input();
    const queued = await w.service.submit(w.actor, input);
    expect(queued.idempotencyKey).toMatch(/^[a-zA-Z0-9._:/-]{1,160}$/);
    expect(
      (await w.service.submit(w.actor, { ...input, idempotencyKey: queued.idempotencyKey })).id
    ).toBe(queued.id);
  } finally {
    await w.close();
  }
});

it('does not renew publication authority when retry is rejected as already pending', async () => {
  const w = await externalWorld();
  try {
    const queued = await w.service.submit(w.actor, w.input(), { reference: 'original' });
    await expect(
      w.service.control(w.owner, queued.id, 'retry', { reference: 'replacement' })
    ).rejects.toMatchObject({ code: 'app_store_operation_pending' });
    expect(await w.state.authorization(queued.id)).toEqual({ reference: 'original' });
  } finally {
    await w.close();
  }
});

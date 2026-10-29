// Real SQLite/filesystem contract tests. No model calls or model substitutes.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { access, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import {
  DataPublications,
  UnifiedDataStore,
  textDigest,
  exploreData,
  type DataInvocation,
  type VersionRef
} from '../packages/plugins/src/builtin/data/index.js';

let root: string,
  db: SqliteDatabase,
  store: UnifiedDataStore,
  publications: DataPublications,
  allowed: boolean;
const inv: DataInvocation = {
  accountId: newEntityId(),
  operationId: newEntityId(),
  sessionId: newEntityId(),
  installationId: newEntityId(),
  releaseDigest: 'sha256:' + 'b'.repeat(64),
  signal: new AbortController().signal
};
async function open() {
  db = await SqliteDatabase.open(join(root, 'data.sqlite'));
  const path = (source: VersionRef) => {
    if (!allowed || source.resource.kind !== 'keeco') throw new Error('source_denied');
    return join(root, source.resource.entityId);
  };
  store = await UnifiedDataStore.open(
    db,
    {
      read: async (_inv, source) => readFile(path(source), 'utf8'),
      authorizeRead: async (_inv, source) => access(path(source))
    },
    {},
    {
      authorize: async () => {
        if (!allowed) throw new Error('query_denied');
      }
    }
  );
  publications = await DataPublications.open(db, store);
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'keeco-data-publications-'));
  allowed = true;
  await open();
});
afterEach(async () => {
  await db?.close();
  if (root) await rm(root, { recursive: true, force: true });
});
async function source(text: string, entityId = newEntityId(), previous: string | null = null) {
  await writeFile(join(root, entityId), text);
  const ref: VersionRef = {
    resource: { kind: 'keeco', owner: 'test-file', entityId },
    revision: textDigest(text),
    digest: textDigest(text),
    readMode: 'conditional'
  };
  return { ...(await store.store(inv, ref, 'document', previous)), entityId };
}
async function prepare(ids: string[]) {
  const result = (await publications.call(inv, 'data.workspace.prepare', {
    generationIds: ids
  })) as { buildId: string };
  return { buildId: result.buildId };
}
async function publish(ids: string[]) {
  return publications.call(inv, 'data.workspace.publish', await prepare(ids)) as Promise<{
    id: string;
    epoch: number;
  }>;
}
async function begin(revisionId?: string) {
  return publications.call(inv, 'data.read.begin', { revisionId }) as Promise<{
    readId: string;
    revisionId: string;
  }>;
}
it('keeps pinned evidence across source updates and process reopen while new readers see the new head', async () => {
  const first = await source('交付时间：周一');
  const old = await publish([first.generationId]);
  const read = await begin();
  const second = await source('交付时间：周五', first.entityId, first.generationId);
  await expect(publications.assertLiveReadAllowed(inv)).rejects.toThrow(
    'data_read_context_required'
  );
  const next = await publish([second.generationId]);
  const pinned = await publications.reader(inv, read.readId);
  expect(pinned.revisionId).toBe(old.id);
  expect(
    await exploreData(pinned.view, inv, 'data.read', { generationId: first.generationId })
  ).toMatchObject({ text: '交付时间：周一' });
  expect((await begin()).revisionId).toBe(next.id);
  await db.close();
  await open();
  const resumed = await publications.reader(inv, read.readId);
  expect(
    await exploreData(resumed.view, inv, 'data.read', { generationId: first.generationId })
  ).toMatchObject({ text: '交付时间：周一' });
  await expect(
    exploreData(resumed.view, inv, 'data.read', { generationId: second.generationId })
  ).rejects.toThrow('data_source_unavailable');
});
it('refuses source changes during build and concurrent or ABA publications without changing the head', async () => {
  const first = await source('第一版');
  const one = await publish([first.generationId]);
  const stale = await prepare([first.generationId]);
  const second = await source('第二版', first.entityId, first.generationId);
  await expect(publications.call(inv, 'data.workspace.publish', stale)).rejects.toThrow();
  expect((await begin()).revisionId).toBe(one.id);
  const pending = await prepare([second.generationId]);
  const two = await publish([second.generationId]);
  await publications.call(inv, 'data.workspace.rollback', {
    revisionId: one.id,
    expectedRevisionId: two.id,
    expectedEpoch: two.epoch
  });
  await expect(publications.call(inv, 'data.workspace.publish', pending)).rejects.toThrow(
    'data_publication_conflict'
  );
  expect((await begin()).revisionId).toBe(one.id);
});
it('retains active and protected revisions; preview is read-only and closing releases the lease', async () => {
  const first = await source('第一版');
  const one = await publish([first.generationId]);
  const read = await begin();
  const second = await source('第二版', first.entityId, first.generationId);
  await publish([second.generationId]);
  expect(await publications.call(inv, 'data.workspace.collect', {})).toMatchObject({
    revisions: []
  });
  await publications.call(inv, 'data.workspace.protect', { revisionId: one.id, protected: true });
  await publications.call(inv, 'data.read.close', { readId: read.readId });
  await publications.assertLiveReadAllowed(inv);
  expect(await publications.call(inv, 'data.workspace.collect', { dryRun: false })).toMatchObject({
    revisions: []
  });
  await publications.call(inv, 'data.workspace.protect', { revisionId: one.id, protected: false });
  expect(await publications.call(inv, 'data.workspace.collect', {})).toMatchObject({
    dryRun: true,
    revisions: [one.id]
  });
  const still = await begin(one.id);
  await publications.call(inv, 'data.read.close', { readId: still.readId });
  await publications.call(inv, 'data.workspace.collect', { dryRun: false });
  await expect(begin(one.id)).rejects.toThrow('data_revision_unavailable');
  expect(
    (await db.query('SELECT id FROM data_generations WHERE id=?', [first.generationId])).rows
  ).toHaveLength(0);
  expect(
    (await db.query('SELECT id FROM data_generations WHERE id=?', [second.generationId])).rows
  ).toHaveLength(1);
  expect(await readFile(join(root, first.entityId), 'utf8')).toBe('第二版');
});
it('removes all sources in a new revision and retains generations referenced by another collection', async () => {
  const first = await source('共享来源的第一版');
  const one = await publish([first.generationId]);
  const other = { ...inv, sessionId: newEntityId(), operationId: newEntityId() };
  await expect(
    publications.call(other, 'data.workspace.prepare', { generationIds: [first.generationId] })
  ).rejects.toThrow('data_source_unavailable');
  // A different session must explicitly ingest the source before publishing it.
  await store.forResource(other, (await store.list(inv, [first.generationId]))[0]!.source);
  const build = (await publications.call(other, 'data.workspace.prepare', {
    generationIds: [first.generationId]
  })) as { buildId: string };
  await publications.call(other, 'data.workspace.publish', { buildId: build.buildId });
  await source('共享来源的第二版', first.entityId, first.generationId);
  await publish([]);
  expect(
    await exploreData(
      (await publications.reader(inv, (await begin()).readId)).view,
      inv,
      'data.sources',
      {}
    )
  ).toMatchObject({ total: 0 });
  expect(await publications.call(inv, 'data.workspace.collect', { dryRun: false })).toMatchObject({
    revisions: [one.id],
    generations: []
  });
  expect(
    (await db.query('SELECT id FROM data_generations WHERE id=?', [first.generationId])).rows
  ).toHaveLength(1);
});
it('pins no authorization: revocation, cross-account, cross-session, cross-run and expired reads fail', async () => {
  const first = await source('保留原文');
  await publish([first.generationId]);
  const read = await begin();
  const reader = await publications.reader(inv, read.readId);
  for (const other of [
    { accountId: newEntityId() },
    { sessionId: newEntityId() },
    { operationId: newEntityId() }
  ]) {
    await expect(publications.reader({ ...inv, ...other }, read.readId)).rejects.toThrow(
      'data_read_context_unavailable'
    );
    await expect(reader.view.list({ ...inv, ...other })).rejects.toThrow(
      'data_read_context_unavailable'
    );
  }
  allowed = false;
  await expect(publications.reader(inv, read.readId)).rejects.toThrow('query_denied');
  allowed = true;
  await db.transaction([
    { sql: 'UPDATE data_publication_readers SET expires_at=0 WHERE id=?', params: [read.readId] }
  ]);
  await expect(publications.reader(inv, read.readId)).rejects.toThrow(
    'data_read_context_unavailable'
  );
});

it('freezes exact bytes, resumes across runs, verifies after source updates and releases abandoned builds', async () => {
  const first = await source('冻结版本');
  const build = await prepare([first.generationId]);
  expect(await publications.call(inv, 'data.build.freeze', build)).toMatchObject({
    verified: true,
    state: 'frozen'
  });
  const next = await source('更新版本', first.entityId, first.generationId);
  const resumed = { ...inv, operationId: newEntityId() };
  expect(await publications.call(resumed, 'data.build.verify', build)).toMatchObject({
    verified: true
  });
  const published = (await publications.call(resumed, 'data.workspace.publish', build)) as {
    id: string;
  };
  expect((await publications.reader(inv, (await begin(published.id)).readId)).revisionId).toBe(
    published.id
  );
  const abandoned = await prepare([next.generationId]);
  await publications.call(inv, 'data.build.abort', abandoned);
  await expect(publications.call(inv, 'data.workspace.publish', abandoned)).rejects.toThrow(
    'data_build_aborted'
  );
  await store.forgetSource(inv, next.generationId);
  expect(await publications.call(inv, 'data.workspace.collect', { dryRun: false })).toMatchObject({
    generations: [next.generationId]
  });
});

it('exports through the artifact owner, restores an immutable build and refuses tampering and revoked access', async () => {
  const { ArtifactService, SqliteArtifactMetaStore, FsBlobStore } =
    await import('@keeco/artifacts');
  const metadata = new SqliteArtifactMetaStore(db);
  await metadata.initialize();
  const artifacts = new ArtifactService(metadata, new FsBlobStore(join(root, 'artifacts')));
  const withArchives = await DataPublications.open(db, store, {
    put: async (content, name, idempotencyKey) => {
      const { record } = await artifacts.put({
        tenantId: inv.accountId,
        createdBy: inv.accountId,
        name,
        mediaType: 'application/json',
        idempotencyKey,
        content: (async function* () {
          yield Buffer.from(content);
        })()
      });
      return { artifactId: record.id, digest: record.digest! };
    },
    read: async (id, digest) => {
      const { record, stream } = await artifacts.open(inv.accountId, id);
      if (record.createdBy !== inv.accountId || record.digest !== digest)
        throw new Error('archive_denied');
      const chunks = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      return Buffer.concat(chunks).toString('utf8');
    }
  });
  const first = await source('归档的证据');
  const one = await publish([first.generationId]);
  const exported = (await withArchives.call(inv, 'data.workspace.export', {
    revisionId: one.id
  })) as { exportId: string; artifactId: string; digest: string };
  await source('新证据', first.entityId, first.generationId);
  await publish([]);
  expect(await publications.call(inv, 'data.workspace.collect', { dryRun: false })).toMatchObject({
    revisions: []
  });
  const restored = (await withArchives.call(inv, 'data.workspace.restore', {
    artifactId: exported.artifactId,
    digest: exported.digest
  })) as { buildId: string; generationIds: string[] };
  expect(restored.generationIds[0]).not.toBe(first.generationId);
  const restoredRevision = (await withArchives.call(inv, 'data.workspace.publish', {
    buildId: restored.buildId
  })) as { id: string };
  const reader = await publications.reader(inv, (await begin(restoredRevision.id)).readId);
  expect(
    await exploreData(reader.view, inv, 'data.read', { generationId: restored.generationIds[0] })
  ).toMatchObject({ text: '归档的证据' });
  await expect(
    withArchives.call(inv, 'data.workspace.restore', {
      artifactId: exported.artifactId,
      digest: 'sha256:' + '0'.repeat(64)
    })
  ).rejects.toThrow();
  allowed = false;
  await expect(
    withArchives.call(inv, 'data.workspace.restore', {
      artifactId: exported.artifactId,
      digest: exported.digest
    })
  ).rejects.toThrow();
  allowed = true;
  await withArchives.call(inv, 'data.workspace.export.release', { exportId: exported.exportId });
  expect(
    (
      (await publications.call(inv, 'data.workspace.collect', { dryRun: true })) as {
        revisions: string[];
      }
    ).revisions
  ).toContain(one.id);
});

// Run from KeeCo root. Actual service + filesystem, in-memory metadata; no database.
import { build } from '../../../../node_modules/esbuild/lib/main.js';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const scratch = await mkdtemp(resolve(tmpdir(), 'keeco-storage-review-'));
const results = {};
try {
  await build({
    stdin: {
      contents: `
      export { ArtifactService } from './packages/artifacts/src/service.ts';
      export { FsBlobStore } from './packages/artifacts/src/blob.ts';
      export { InMemoryArtifactMetaStore } from './packages/artifacts/src/memory.ts';
      export { archiveDueTraces } from './packages/traces/src/archive.ts';
      export { newEntityId } from './packages/ids/src/index.ts';
    `,
      resolveDir: process.cwd(),
      loader: 'ts'
    },
    outfile: `${scratch}/source.mjs`,
    bundle: true,
    platform: 'node',
    format: 'esm',
    alias: { '@keeco/ids': resolve('packages/ids/src/index.ts') },
    logLevel: 'silent'
  });
  const { ArtifactService, FsBlobStore, InMemoryArtifactMetaStore, archiveDueTraces, newEntityId } =
    await import(`${scratch}/source.mjs`);
  const tenantId = newEntityId(),
    createdBy = newEntityId();
  const bytes = () =>
    (async function* () {
      yield Buffer.from('same content');
    })();
  const input = (name) => ({
    tenantId,
    createdBy,
    name,
    mediaType: 'text/plain',
    content: bytes()
  });
  const readable = async (service, record) => {
    try {
      const { stream } = await service.open(tenantId, record.id);
      for await (const _ of stream) {
      }
      return true;
    } catch {
      return false;
    }
  };
  {
    const meta = new InMemoryArtifactMetaStore(),
      blobs = new FsBlobStore(`${scratch}/delete-race`);
    const service = new ArtifactService(meta, blobs);
    const first = (await service.put(input('first'))).record;
    const reached = Promise.withResolvers(),
      release = Promise.withResolvers();
    const update = meta.updateStatus.bind(meta);
    meta.updateStatus = async (...args) => {
      if (args[2].status === 'available' && args[1] !== first.id) {
        reached.resolve();
        await release.promise;
      }
      return update(...args);
    };
    const pending = service.put(input('second'));
    await reached.promise; // Second blob commit has finished; metadata not yet published.
    await service.remove(tenantId, first.id);
    release.resolve();
    const second = (await pending).record;
    results.deleteDuringDedupPublish = {
      status: second.status,
      readable: await readable(service, second)
    };
    assert.equal(results.deleteDuringDedupPublish.readable, false);
  }
  {
    const meta = new InMemoryArtifactMetaStore(),
      blobs = new FsBlobStore(`${scratch}/rollback`);
    const service = new ArtifactService(meta, blobs);
    const first = (await service.put(input('first'))).record;
    const update = meta.updateStatus.bind(meta);
    meta.updateStatus = async (...args) =>
      args[2].status === 'available' && args[1] !== first.id ? false : update(...args);
    let code;
    try {
      await service.put(input('second'));
    } catch (error) {
      code = error.code;
    }
    results.failedMetadataDeletesSharedBlob = {
      code,
      firstStatus: (await service.get(tenantId, first.id)).status,
      firstReadable: await readable(service, first)
    };
    assert.equal(results.failedMetadataDeletesSharedBlob.firstReadable, false);
  }
  {
    const meta = new InMemoryArtifactMetaStore(),
      blobs = new FsBlobStore(`${scratch}/gc-race`);
    const service = new ArtifactService(meta, blobs);
    const reached = Promise.withResolvers(),
      release = Promise.withResolvers();
    const commit = blobs.commit.bind(blobs);
    blobs.commit = async (...args) => {
      reached.resolve();
      await release.promise;
      return commit(...args);
    };
    const pending = service.put(input('in-progress'));
    await reached.promise; // Row now verifying, staging file still required.
    const collected = await service.collectGarbage();
    release.resolve();
    let code;
    try {
      await pending;
    } catch (error) {
      code = error.code;
    }
    results.garbageCollectionDuringVerify = {
      stagingDiscarded: collected.stagingDiscarded,
      uploadError: code
    };
    assert.equal(code, 'ENOENT');
  }
  {
    const meta = new InMemoryArtifactMetaStore(),
      blobs = new FsBlobStore(`${scratch}/stale-upload`);
    const service = new ArtifactService(meta, blobs);
    const id = newEntityId();
    await meta.insert(
      {
        id,
        tenantId,
        createdBy,
        name: 'interrupted',
        mediaType: 'text/plain',
        status: 'uploading',
        sizeBytes: 0,
        digest: null,
        blobKey: null,
        failureReason: null,
        deletedAt: null,
        createdAt: new Date(0),
        updatedAt: new Date(0)
      },
      null
    );
    await blobs.putStaging(id, bytes());
    const collected = await service.collectGarbage();
    results.staleUploading = {
      stagingDiscarded: collected.stagingDiscarded,
      remaining: (await blobs.listStaging()).length
    };
    assert.equal(results.staleUploading.remaining, 1);
  }
  {
    const pool = {
      query: async () => ({ rows: [{ total_tokens: 1 }] }),
      connect: async () => {
        throw Error('unexpected write transaction');
      }
    };
    let writes = 0;
    const store = {
      put: async () => {
        writes++;
      }
    };
    const report = await archiveDueTraces({ pool, store, tenantId, hotRetentionDays: 7 });
    results.scheduledArchiveDefault = {
      mode: report.mode,
      scanned: report.scanned,
      deleted: report.deleted,
      objectWrites: writes
    };
    assert.equal(report.mode, 'dry-run');
  }
  await writeFile(
    new URL('./storage-results.json', import.meta.url),
    JSON.stringify({ node: process.version, results }, null, 2) + '\n'
  );
  console.log(JSON.stringify(results, null, 2));
} finally {
  await rm(scratch, { recursive: true, force: true });
}

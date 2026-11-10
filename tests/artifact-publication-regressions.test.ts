import { deferred } from './helpers/resource-deferred.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ArtifactService, FsBlobStore, InMemoryArtifactMetaStore } from '@keeco/artifacts';
import { newEntityId } from '@keeco/ids';

describe('artifact publication and collection', () => {
  it('serializes concurrent publication/deletion/GC and retains shared content', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-artifact-regression-'));
    try {
      const meta = new InMemoryArtifactMetaStore(),
        blobs = new FsBlobStore(directory);
      const a = new ArtifactService(meta, blobs),
        b = new ArtifactService(meta, blobs);
      const tenantId = newEntityId(),
        createdBy = newEntityId();
      const put = () =>
        b.put({
          tenantId,
          createdBy,
          name: 'same',
          mediaType: 'text/plain',
          content: (async function* () {
            yield Buffer.from('same');
          })()
        });
      const first = await put();
      const [second] = await Promise.all([
        put(),
        a.remove(tenantId, first.record.id),
        a.collectGarbage()
      ]);
      const { stream } = await b.open(tenantId, second.record.id);
      let text = '';
      for await (const chunk of stream) text += Buffer.from(chunk).toString();
      expect(text).toBe('same');
      await b.remove(tenantId, second.record.id);
      const third = await put();
      expect(third.record.blobKey).not.toBe(second.record.blobKey);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it('does not let GC discard an in-flight verifying upload', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-artifact-verifying-'));
    try {
      const meta = new InMemoryArtifactMetaStore(),
        blobs = new FsBlobStore(directory);
      const service = new ArtifactService(meta, blobs);
      const entered = deferred<void>(),
        finish = deferred<void>();
      const commit = blobs.commit.bind(blobs);
      blobs.commit = async (...args) => {
        entered.resolve();
        await finish.promise;
        return commit(...args);
      };
      const tenantId = newEntityId();
      const upload = service.put({
        tenantId,
        createdBy: newEntityId(),
        name: 'file',
        mediaType: 'text/plain',
        content: (async function* () {
          yield Buffer.from('bytes');
        })()
      });
      await entered.promise;
      const gc = service.collectGarbage();
      finish.resolve();
      const result = await upload;
      await gc;
      await expect(service.open(tenantId, result.record.id)).resolves.toBeDefined();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

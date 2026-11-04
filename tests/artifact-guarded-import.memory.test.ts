import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { ArtifactService, FsBlobStore, InMemoryArtifactMetaStore } from '@keeco/artifacts';
it('memory recovery retires the guarded record without collecting another live shared reference', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-files-memory-'));
  try {
    const meta = new InMemoryArtifactMetaStore(),
      blobs = new FsBlobStore(directory),
      service = new ArtifactService(meta, blobs);
    const tenantId = newEntityId(),
      createdBy = newEntityId();
    const first = await service.put({
      tenantId,
      createdBy,
      name: 'kept.txt',
      mediaType: 'text/plain',
      content: (async function* () {
        yield Buffer.from('shared bytes');
      })()
    });
    const guarded = {
      ...first.record,
      id: newEntityId(),
      status: 'verifying' as const,
      recoveryPolicy: 'retire-on-interruption' as const
    };
    await meta.insert(guarded, 'guarded');
    const recovery = new ArtifactService(meta, blobs, () => new Date(Date.now() + 60 * 60 * 1000));
    expect((await recovery.reconcile()).promoted).toBe(0);
    expect(await meta.get(tenantId, guarded.id)).toMatchObject({
      status: 'failed',
      failureReason: 'guarded_import_interrupted'
    });
    await recovery.collectGarbage();
    const opened = await recovery.open(tenantId, first.record.id);
    let content = '';
    for await (const chunk of opened.stream) content += Buffer.from(chunk).toString();
    expect(content).toBe('shared bytes');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

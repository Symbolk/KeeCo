import { expect } from 'vitest';
import { ArtifactService, type ArtifactMetaStore, type ArtifactBlobStore } from '@keeco/artifacts';
import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import { deferred } from './resource-deferred.js';

type Hooks = {
  requesting?(key: string): void;
  entered?(key: string): void;
  left?(key: string): void;
  listed?(rows: Awaited<ReturnType<ArtifactMetaStore['listCollectable']>>): Promise<void>;
  updating?(...args: Parameters<ArtifactMetaStore['updateStatus']>): Promise<void>;
};
/** Instrument the real scoped store too: PostgreSQL nested locks must stay on its acquired client. */
function observe(store: ArtifactMetaStore, hooks: Hooks): ArtifactMetaStore {
  return new Proxy(store, {
    get(target, key) {
      if (key === 'coordinate')
        return <T>(name: string, work: (store: ArtifactMetaStore) => Promise<T>) => {
          hooks.requesting?.(name);
          return target.coordinate(name, async (scoped) => {
            hooks.entered?.(name);
            try {
              return await work(observe(scoped, hooks));
            } finally {
              hooks.left?.(name);
            }
          });
        };
      if (key === 'listCollectable')
        return async (...args: Parameters<ArtifactMetaStore['listCollectable']>) => {
          const rows = await target.listCollectable(...args);
          await hooks.listed?.(rows);
          return rows;
        };
      if (key === 'updateStatus')
        return async (...args: Parameters<ArtifactMetaStore['updateStatus']>) => {
          await hooks.updating?.(...args);
          return target.updateStatus(...args);
        };
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
}

export const retiredGcSchedules = ['gc-before-update', 'stale-list', 'retry-before-claim'] as const;
export async function exerciseRetiredRetryGc(
  meta: ArtifactMetaStore,
  retryMeta: ArtifactMetaStore,
  blobs: ArtifactBlobStore,
  owner: { tenantId: string; userId: string },
  schedule: (typeof retiredGcSchedules)[number]
) {
  const bytes = Buffer.from(`original guarded export ${schedule}`);
  const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
  const key = `retired:${newEntityId()}`;
  const input = () => ({
    tenantId: owner.tenantId,
    createdBy: owner.userId,
    name: 'export.bundle',
    mediaType: 'application/x-keeco-export',
    expectedDigest: digest,
    idempotencyKey: key,
    recoveryPolicy: 'retire-on-interruption' as const,
    content: (async function* () {
      yield bytes;
    })()
  });
  const producer = new ArtifactService(meta, blobs);
  const commit = blobs.commit.bind(blobs);
  blobs.commit = async (...args) => {
    await commit(...args);
    throw new Error('lost commit acknowledgement');
  };
  try {
    await expect(producer.put(input())).rejects.toThrow('lost commit acknowledgement');
  } finally {
    blobs.commit = commit;
  }
  const retired = (await meta.findByIdempotencyKey(owner.tenantId, key))!;
  expect(retired).toMatchObject({
    status: 'failed',
    failureReason: 'publication_failed',
    recoveryPolicy: 'retire-on-interruption',
    digest
  });
  expect(retired.blobKey).toBeTruthy();
  expect(await blobs.blobInfo!(retired.blobKey!)).not.toBeNull();
  const paused = deferred<void>(),
    release = deferred<void>(),
    attempting = deferred<void>();
  let gcOwnsRecord = false;
  const gcHooks: Hooks = {
    requesting: (name) => {
      if (schedule === 'retry-before-claim' && name === `record:${retired.id}`)
        attempting.resolve();
    },
    entered: (name) => {
      if (name === `record:${retired.id}`) gcOwnsRecord = true;
    },
    left: (name) => {
      if (name === `record:${retired.id}`) gcOwnsRecord = false;
    },
    listed: async (rows) => {
      if (schedule === 'stale-list' || schedule === 'retry-before-claim') {
        expect(rows.some((row) => row.id === retired.id)).toBe(true);
        if (schedule === 'stale-list') {
          paused.resolve();
          await release.promise;
        } else if (!gcOwnsRecord) attempting.resolve();
      }
    },
    updating: async (_tenant, id, patch) => {
      if (
        schedule === 'gc-before-update' &&
        id === retired.id &&
        patch.status === 'failed' &&
        patch.blobKey === null
      ) {
        paused.resolve();
        await release.promise;
      }
    }
  };
  const retryHooks: Hooks = {
    requesting: (name) => {
      if (schedule === 'gc-before-update' && name === `record:${retired.id}`) attempting.resolve();
    },
    updating: async (_tenant, id, patch) => {
      if (schedule === 'retry-before-claim' && id === retired.id && patch.status === 'uploading') {
        paused.resolve();
        await release.promise;
      }
    }
  };
  const collector = new ArtifactService(observe(meta, gcHooks), blobs);
  const retrier = new ArtifactService(observe(retryMeta, retryHooks), blobs);
  let gc: Promise<unknown> | undefined;
  let retry: ReturnType<ArtifactService['retryRetiredPublication']> | undefined;
  try {
    if (schedule === 'retry-before-claim') {
      retry = retrier.retryRetiredPublication(input());
      await paused.promise;
      gc = collector.collectGarbage();
      await attempting.promise;
      release.resolve();
    } else {
      gc = collector.collectGarbage();
      await paused.promise;
      if (schedule === 'gc-before-update')
        expect(await blobs.blobInfo!(retired.blobKey!)).toBeNull();
      retry = retrier.retryRetiredPublication(input());
      if (schedule === 'stale-list') await retry;
      else {
        await attempting.promise;
        // Force the reviewed interleaving when GC has no record ownership; a fixed
        // collector owns it, so release GC before awaiting the legitimately blocked retry.
        if (!gcOwnsRecord) await retry;
      }
      release.resolve();
    }
    const [receipt] = await Promise.all([retry, gc]);
    expect(receipt.record).toMatchObject({
      id: retired.id,
      status: 'available',
      digest,
      recoveryPolicy: 'retire-on-interruption'
    });
    expect((await meta.findByIdempotencyKey(owner.tenantId, key))?.id).toBe(retired.id);
    const read = async (id: string) => {
      let result = '';
      for await (const chunk of (await retrier.open(owner.tenantId, id)).stream)
        result += Buffer.from(chunk).toString();
      return result;
    };
    expect(await read(receipt.record.id)).toBe(bytes.toString());
    // A normal original producer sharing the successful retry's physical blob
    // remains readable through removal and another GC pass.
    const shared = await producer.put({ ...input(), idempotencyKey: `shared:${key}` });
    expect(shared.record.blobKey).toBe(receipt.record.blobKey);
    await producer.remove(owner.tenantId, receipt.record.id);
    await producer.collectGarbage();
    expect(await read(shared.record.id)).toBe(bytes.toString());
  } finally {
    release.resolve();
    await Promise.allSettled([retry, gc].filter((value) => value !== undefined));
    await Promise.all([producer.close(), collector.close(), retrier.close()]);
  }
}

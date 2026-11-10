import { expect, it } from 'vitest';
import {
  InMemoryCompositionPublicationStore,
  cordisHost,
  disposePublishedComposition,
  lockProfile,
  resolveProfile
} from '@keeco/plugins';
import { openComposition } from '@keeco/plugins';
import { Context } from '@keeco/cordis';

const publication = lockProfile(
  resolveProfile([{ id: 'empty', version: '1.0.0', entries: [], peers: cordisHost }], cordisHost),
  []
);

it('fences a published owner before disposal and records cleanup only after it completes', async () => {
  const store = new InMemoryCompositionPublicationStore();
  await store.save(publication);
  const claim = await store.claim('scope', publication.publicationId, 'worker', new Date(), 60_000);
  expect(await store.ready(claim, new Date())).toBe(true);
  let observedFenced = false;
  let executionStopped = false;
  expect(
    await disposePublishedComposition(
      store,
      claim,
      {
        dispose: async () => {
          expect(executionStopped).toBe(true);
          observedFenced = !(await store.isReady(claim, new Date()));
          expect(await store.renew(claim, new Date(), 60_000)).toBe(false);
          expect(await store.unconfirmed('scope', new Date(Date.now() + 61_000))).toEqual([
            expect.objectContaining({ ownerId: 'worker', state: 'releasing' })
          ]);
        }
      },
      async () => {
        expect(await store.isReady(claim, new Date())).toBe(false);
        executionStopped = true;
      }
    )
  ).toBe(true);
  expect(observedFenced).toBe(true);
  expect(await store.unconfirmed('scope', new Date(Date.now() + 61_000))).toEqual([]);
});

it('keeps a failed Cordis disposal visible until a later confirmed release', async () => {
  const store = new InMemoryCompositionPublicationStore();
  await store.save(publication);
  const claim = await store.claim('scope', publication.publicationId, 'worker', new Date(), 60_000);
  await store.ready(claim, new Date());
  await expect(
    disposePublishedComposition(store, claim, {
      dispose: async () => {
        throw new Error('effect cleanup failed');
      }
    })
  ).rejects.toThrow('effect cleanup failed');
  expect(await store.unconfirmed('scope', new Date())).toEqual([
    expect.objectContaining({ ownerId: 'worker', state: 'release_failed' })
  ]);
  expect(await disposePublishedComposition(store, claim, { dispose: async () => undefined })).toBe(
    true
  );
  expect(await store.unconfirmed('scope', new Date())).toEqual([]);
});

it('propagates a real nested Cordis disposer failure through the publication receipt and retries it', async () => {
  const root = new Context();
  const composition = openComposition(root, [{ id: 'resource', name: '@test/resource' }]);
  let fail = true,
    calls = 0;
  await composition.mount({
    name: '@test/resource',
    plugin: {
      apply(ctx) {
        ctx.effect(() => () => {
          calls++;
          if (fail) throw new Error('device close failed');
        });
      }
    }
  });
  const store = new InMemoryCompositionPublicationStore();
  await store.save(publication);
  const claim = await store.claim(
    'real-cleanup',
    publication.publicationId,
    'worker',
    new Date(),
    60_000
  );
  await store.ready(claim, new Date());
  await expect(disposePublishedComposition(store, claim, composition)).rejects.toThrow();
  expect(await store.unconfirmed('real-cleanup', new Date())).toEqual([
    expect.objectContaining({ state: 'release_failed' })
  ]);
  fail = false;
  expect(await disposePublishedComposition(store, claim, composition)).toBe(true);
  expect(calls).toBeGreaterThanOrEqual(2);
  expect(await store.unconfirmed('real-cleanup', new Date())).toEqual([]);
  await root.fiber.dispose();
});

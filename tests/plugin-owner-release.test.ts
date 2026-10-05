import { expect, it } from 'vitest';
import {
  InMemoryCompositionPublicationStore,
  cordisHost,
  disposePublishedComposition,
  lockProfile,
  resolveProfile
} from '@keeco/plugins';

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

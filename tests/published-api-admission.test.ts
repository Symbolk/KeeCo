import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  cordisHost,
  InMemoryCompositionPublicationStore,
  lockProfile,
  resolveProfile
} from '@keeco/plugins';
import { prepareMountedPublishedApiAdmission } from '../apps/api/src/published-admission.js';

it('withdraws API admission when its real Fiber disappears and keeps failed cleanup unconfirmed', async () => {
  const code = Buffer.from('compiled API module');
  const digest = `sha256:${createHash('sha256').update(code).digest('hex')}`;
  const mountedEntries = [{ id: 'api-entry', name: '@test/api' }];
  const profile = lockProfile(
    {
      ...resolveProfile(
        [{ id: 'api-test', version: '1.0.0', peers: cordisHost, entries: mountedEntries }],
        cordisHost
      ),
      deployment: { apiEntryIds: ['api-entry'], workerEntryIds: ['api-entry'] }
    },
    [{ name: '@test/api', version: '1.0.0', digest, tenantId: 'tenant', artifactId: 'code' }]
  );
  const store = new InMemoryCompositionPublicationStore();
  await store.save(profile);
  let active = true;
  const candidate = await prepareMountedPublishedApiAdmission({
    store,
    profile,
    mountedEntries,
    composition: {
      snapshot: () => [{ id: 'api-entry', name: '@test/api', active }]
    },
    modules: [
      {
        name: '@test/api',
        version: '1.0.0',
        digest,
        openCode: async function* () {
          yield code;
        }
      }
    ],
    verifyArtifact: async () => undefined,
    scope: 'scope',
    ownerId: 'api-owner',
    leaseTtlMs: 1_000
  });
  expect(await candidate.ownerFor('scope', profile.publicationId)).toEqual(candidate.claim);
  active = false;
  expect(await candidate.ownerFor('scope', profile.publicationId)).toBeNull();
  await candidate.beginClose();
  await candidate.confirmClose(false);
  expect(await store.isReady(candidate.claim, new Date())).toBe(false);
  expect(await store.unconfirmed('scope', new Date())).toEqual([
    expect.objectContaining({ ownerId: 'api-owner', state: 'release_failed' })
  ]);
});

import { expect } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  creatorDigest,
  captureCreatorCreation,
  type CreatorJob,
  type CreatorCreationContext,
  type CreatorStore
} from '@keeco/creator-runtime';

export function creatorEvidenceJob(): CreatorJob {
  return {
    id: newEntityId(),
    tenantId: newEntityId(),
    userId: newEntityId(),
    sessionId: newEntityId(),
    requestKey: 'isolated-creation',
    requestDigest: creatorDigest('request'),
    command: 'agent-creator',
    capability: 'agent.create',
    input: {},
    generation: 1,
    version: 0,
    state: 'collecting',
    pins: {},
    usedCapabilities: [],
    artifacts: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

export function creatorEvidenceContext(job: CreatorJob): CreatorCreationContext {
  return {
    subject: {
      scope: { tenantId: job.tenantId, userId: job.userId },
      creator: { kind: 'account', id: newEntityId() },
      deviceId: null
    },
    source: { kind: 'host' },
    assertCurrent: async () => {}
  };
}

/** Domain persistence contract. No model execution or fake model result is used. */
export async function creatorEvidenceStoreContract(
  store: CreatorStore,
  reader: CreatorStore = store
) {
  const job = creatorEvidenceJob();
  const context = creatorEvidenceContext(job);
  job.creation = await captureCreatorCreation(job, context);
  const original = structuredClone(job.creation);
  await store.create(job);
  expect((await reader.get(job, job.id))?.creation).toEqual(original);
  expect(await reader.get({ ...job, tenantId: newEntityId() }, job.id)).toBeNull();
  expect(await reader.get({ ...job, userId: newEntityId() }, job.id)).toBeNull();
  expect(await reader.get({ ...job, sessionId: newEntityId() }, job.id)).toBeNull();

  const retry = { ...job, id: newEntityId() };
  retry.creation = await captureCreatorCreation(retry, context);
  expect((await store.create(retry)).creation).toEqual(original);
  retry.creation = await captureCreatorCreation(retry, {
    ...context,
    subject: { ...context.subject, deviceId: newEntityId() }
  });
  expect((await store.create(retry)).creation).toEqual(original);
  const foreign = creatorEvidenceContext(retry);
  retry.creation = await captureCreatorCreation(retry, foreign);
  await expect(store.create(retry)).rejects.toThrow('creator_creation_identity_invalid');
  const { creation: _evidence, ...unproven } = retry;
  await expect(store.create(unproven)).rejects.toThrow('creator_creation_identity_invalid');

  await store.locked(job, job.id, async (current, checkpoint) => {
    current.state = 'draft';
    current.input = { changed: 'content' };
    await checkpoint();
  });
  expect((await reader.get(job, job.id))?.creation).toEqual(original);
  await expect(
    store.locked(job, job.id, async (current, checkpoint) => {
      delete current.creation;
      await checkpoint();
    })
  ).rejects.toThrow('creator_creation_evidence_immutable');
  await expect(
    store.locked(job, job.id, async (current, checkpoint) => {
      current.creation = await captureCreatorCreation(current, creatorEvidenceContext(current));
      await checkpoint();
    })
  ).rejects.toThrow('creator_creation_evidence_immutable');
  expect((await reader.get(job, job.id))?.creation).toEqual(original);

  const cancelled = await reader.requestCancellation(job, job.id, {
    actorUserId: job.userId,
    requestedAt: new Date().toISOString(),
    source: { kind: 'button', id: newEntityId() }
  });
  expect(cancelled.creation).toEqual(original);
  await store.locked(job, job.id, async (current, checkpoint) => {
    current.generation++;
    current.state = 'draft';
    await checkpoint(null, {
      expectedVersion: current.version,
      source: { kind: 'button', id: newEntityId() }
    });
  });
  expect((await reader.get(job, job.id))?.creation).toEqual(original);

  const legacy = creatorEvidenceJob();
  await store.create(legacy);
  const provenRetry = { ...legacy, id: newEntityId() };
  const proposed = {
    ...provenRetry,
    creation: await captureCreatorCreation(provenRetry, creatorEvidenceContext(provenRetry))
  };
  expect((await store.create(proposed)).creation).toBeUndefined();
  await expect(
    store.locked(legacy, legacy.id, async (current, checkpoint) => {
      current.creation = await captureCreatorCreation(current, creatorEvidenceContext(current));
      await checkpoint();
    })
  ).rejects.toThrow('creator_creation_evidence_immutable');
  expect((await reader.get(legacy, legacy.id))?.creation).toBeUndefined();
  return { job, original, context };
}

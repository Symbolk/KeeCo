import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  currentModelInvocationOrigin,
  withModelInvocationOrigin,
  type InvocationContext
} from '@keeco/agent-runtime';

const origin = (): InvocationContext => ({
  runId: newEntityId(),
  callId: newEntityId(),
  attemptId: newEntityId(),
  generation: 1,
  bindingDigest: 'sealed',
  principal: {
    tenantId: newEntityId(),
    workspaceId: newEntityId(),
    subjectId: newEntityId(),
    subjectKind: 'user',
    source: 'automation'
  },
  modelIdentifier: null,
  modelCatalogId: null,
  modelSemanticDigest: null,
  agentReleaseId: null,
  tool: null
});

it('isolates concurrent origins and copies both the stored and returned authority', async () => {
  const inputs = Array.from({ length: 8 }, origin);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const jobs = inputs.map((input) => {
    const expected = structuredClone(input);
    const task = withModelInvocationOrigin(input, async () => {
      await gate;
      expect(currentModelInvocationOrigin()).toEqual(expected);
      const read = currentModelInvocationOrigin()!;
      Object.assign(read.principal, { subjectId: 'mutated-copy' });
      await Promise.resolve();
      expect(currentModelInvocationOrigin()).toEqual(expected);
    });
    Object.assign(input.principal, { subjectId: 'mutated-source' });
    return task;
  });
  expect(currentModelInvocationOrigin()).toBeUndefined();
  release();
  await Promise.all(jobs);
  expect(currentModelInvocationOrigin()).toBeUndefined();
});

it('restores the parent context after nested failure without leaking to the caller', async () => {
  const parent = origin();
  const child = origin();
  await withModelInvocationOrigin(parent, async () => {
    await expect(
      withModelInvocationOrigin(child, async () => {
        await Promise.resolve();
        expect(currentModelInvocationOrigin()).toEqual(child);
        throw Error('child failed');
      })
    ).rejects.toThrow('child failed');
    expect(currentModelInvocationOrigin()).toEqual(parent);
  });
  expect(currentModelInvocationOrigin()).toBeUndefined();
});

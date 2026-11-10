import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import type { RunRecord } from '@keeco/agent-runtime';
import { LocalRunContinuation } from '../apps/api/src/local-run-continuation.js';

it('refuses remote sealing while a source goal can still wake, before cancelling or exporting anything', async () => {
  const tenantId = newEntityId(),
    userId = newEntityId(),
    ownerId = newEntityId(),
    sessionId = newEntityId();
  const sourceId = newEntityId(),
    callerId = newEntityId(),
    deviceId = newEntityId(),
    grantId = newEntityId();
  let actorOwner: string | undefined = ownerId;
  const principal = { subject: { kind: 'user', id: userId } };
  const caller = { id: callerId, tenantId, input: { principal } } as RunRecord;
  const seal = vi.fn(),
    agent = vi.fn();
  const deps = {
    runs: {
      getRun: async () => ({ id: sourceId, tenantId, sessionId, input: { principal } }),
      sealRemoteContinuation: seal
    },
    actor: async () => ({ tenantId, userId, ...(actorOwner ? { ownerId: actorOwner } : {}) }),
    agent,
    sessions: {
      getSession: async () => ({
        mainRunId: sourceId,
        ownerType: 'human',
        ownerId: userId,
        lifecycle: 'open'
      }),
      listMemberships: async () => [],
      listGoals: async () => [{ status: 'active' }]
    },
    tasks: {
      targets: vi.fn(async (requested: string) =>
        requested !== ownerId
          ? []
          : [
              {
                target: `device:${deviceId}:${grantId}`,
                execution: {},
                capabilities: ['task.continuation']
              }
            ]
      )
    },
    peer: {
      trust: {
        pairsForOwner: vi.fn(async () => [
          { id: newEntityId(), state: 'paired', peerDeviceId: deviceId }
        ])
      }
    }
  } as unknown as ConstructorParameters<typeof LocalRunContinuation>[0];
  await expect(
    new LocalRunContinuation(deps).prepare(caller, {
      runId: sourceId,
      target: `device:${deviceId}:${grantId}`,
      sourceGrantId: newEntityId(),
      delegationId: newEntityId()
    })
  ).rejects.toThrow('run_continuation_goal_active');
  expect(deps.tasks.targets).toHaveBeenCalledWith(ownerId);
  expect(deps.peer.trust.pairsForOwner).toHaveBeenCalledWith(ownerId);
  expect(agent).not.toHaveBeenCalled();
  expect(seal).not.toHaveBeenCalled();
  for (const wrongOwner of [undefined, newEntityId()]) {
    actorOwner = wrongOwner;
    await expect(
      new LocalRunContinuation(deps).prepare(caller, {
        runId: sourceId,
        target: `device:${deviceId}:${grantId}`,
        sourceGrantId: newEntityId(),
        delegationId: newEntityId()
      })
    ).rejects.toThrow(wrongOwner ? 'peer_task_target_unavailable' : 'run_continuation_not_owned');
    expect(agent).not.toHaveBeenCalled();
    expect(seal).not.toHaveBeenCalled();
  }
});

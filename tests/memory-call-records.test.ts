import { afterEach, expect, it, vi } from 'vitest';
import { Context } from '@keeco/cordis';
import { newEntityId } from '@keeco/ids';
import { memoryCallPlugin } from '@keeco/execution-plane';
import { InMemorySessionStore, createMemorySessionCore } from '@keeco/session';
import { sealModelDispatchInput, type CallCorrelationRecord } from '@keeco/harness';
import type { RunRecord } from '@keeco/agent-runtime';
import { memoryMaterialDigest, type ResourceMemoryMaterials } from '@keeco/plugins/builtin/memory';
import { hasEnteredMemory } from '../packages/execution-plane/src/session-memory-event.js';
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0)) await fn();
});
async function fixture(projected = true) {
  const actor = { tenantId: newEntityId(), userId: newEntityId() },
    sessionId = newEntityId(),
    runId = newEntityId(),
    callId = newEntityId();
  const core = createMemorySessionCore(),
    sessions = new InMemorySessionStore(core);
  await sessions.createSession({
    sessionId,
    ...actor,
    workspaceId: newEntityId(),
    ownerType: 'human',
    ownerId: actor.userId,
    title: '记忆验收',
    now: new Date()
  });
  const itemId = `native-call:${runId}:${callId}`;
  const payload = { kind: 'model', runId, callId, sourceInputSeq: 1 };
  if (projected)
    await sessions.foldItemEvent(actor, sessionId, {
      itemId,
      kind: 'call',
      parentItemId: null,
      audience: 'members',
      throughSeq: 1,
      payload,
      now: new Date()
    });
  else
    await sessions.appendEvents(actor, sessionId, [
      {
        eventId: `call-event:${callId}`,
        itemId,
        type: 'call.updated',
        source: { kind: 'run', id: runId, eventId: `call-event:${callId}` },
        actor: { type: 'service', id: 'run-projection' },
        payload,
        occurredAt: new Date()
      }
    ]);
  const run = {
    id: runId,
    tenantId: actor.tenantId,
    executionKind: 'harness',
    input: {
      principal: { subject: { kind: 'user', id: actor.userId } },
      sessionContext: { sessionId, sourceInputSeq: 1 }
    }
  } as unknown as RunRecord;
  const text = '历史原文';
  const material = {
    source: {
      provider: 'keeco.memory',
      resourceType: 'personal',
      id: newEntityId(),
      part: 'body',
      revision: '3',
      digest: memoryMaterialDigest(text)
    },
    label: '个人记忆',
    visibility: 'private' as const,
    form: 'original' as const,
    mediaType: 'text/plain' as const,
    text
  };
  const snapshot: ResourceMemoryMaterials = {
    format: 'keeco.resource-memory.v1',
    scope: { kind: 'resource', ...actor, sessionId },
    trust: 'reference',
    materials: [material],
    selection: {
      policy: { id: 'context.relevance', version: '1' },
      inputDigest: 'input',
      sourceDigest: 'sources',
      queryDigest: 'query',
      maxBytes: null,
      materials: [
        {
          key: JSON.stringify(Object.values(material.source).slice(0, 4)),
          revision: '3',
          digest: material.source.digest,
          disposition: 'selected'
        }
      ]
    }
  };
  const content = JSON.stringify(snapshot);
  let call: CallCorrelationRecord = {
    runId,
    callId,
    attemptId: newEntityId(),
    providerOrTool: 'model',
    kind: 'model',
    dispatchState: 'completed',
    modelInput: {
      ...sealModelDispatchInput({
        contextEvidence: [
          {
            kind: 'keeco.references',
            value: {
              references: [
                { id: 'keeco.core-memory', content, digest: memoryMaterialDigest(content) }
              ]
            }
          }
        ]
      }),
      entry: { version: 'native-model-entry-v1', phase: 'entered', attempts: 1, priorAttempts: [] }
    }
  };
  const authorizeHistory = vi.fn(async () => true);
  const ledger = { loadCorrelations: vi.fn(async () => [structuredClone(call)]) };
  const ctx = new Context(),
    fiber = ctx.plugin(
      memoryCallPlugin({
        sessions,
        runs: { getRun: async () => structuredClone(run) },
        ledger,
        memory: () => ({
          readMaterials: async () => {
            throw new Error('must not reconstruct');
          },
          authorizeHistory
        })
      })
    );
  await fiber;
  cleanup.push(() => fiber.dispose());
  const read = () => ctx.get('memoryCalls')!.read(actor, sessionId, itemId);
  return {
    actor,
    core,
    sessions,
    sessionId,
    run,
    ledger,
    authorizeHistory,
    read,
    call: () => call,
    setCall: (value: CallCorrelationRecord) => {
      call = value;
    },
    itemId,
    ctx,
    fiber
  };
}
it('reads original versions from the sealed request without reconstructing current memory', async () => {
  const f = await fixture();
  expect(await f.read()).toMatchObject({
    state: 'entered',
    policy: { version: '1' },
    materials: [{ text: '历史原文', source: { revision: '3' }, reason: 'selected' }]
  });
  expect(f.authorizeHistory).toHaveBeenCalledTimes(2);
});

it('projects memory presence only for a sealed entered request of this session and owner', async () => {
  const f = await fixture();
  const scope = { ...f.actor, sessionId: f.sessionId };
  expect(hasEnteredMemory(f.call(), scope)).toBe(true);
  expect(hasEnteredMemory(f.call(), { ...scope, userId: newEntityId() })).toBe(false);
  expect(hasEnteredMemory(f.call(), { ...scope, sessionId: newEntityId() })).toBe(false);
  const call = f.call();
  expect(
    hasEnteredMemory(
      {
        ...call,
        modelInput: {
          ...call.modelInput!,
          entry: { ...call.modelInput!.entry!, phase: 'prepared' }
        }
      },
      scope
    )
  ).toBe(false);
  expect(
    hasEnteredMemory(
      { ...call, modelInput: { ...call.modelInput!, requestDigest: 'sha256:' + '0'.repeat(64) } },
      scope
    )
  ).toBe(false);
  expect(
    hasEnteredMemory(
      {
        ...call,
        modelInput: {
          ...sealModelDispatchInput({ contextEvidence: [] }),
          entry: call.modelInput!.entry!
        }
      },
      scope
    )
  ).toBe(false);
});
it('hides all source metadata when authorization is revoked', async () => {
  const f = await fixture();
  f.authorizeHistory.mockResolvedValue(false);
  const result = await f.read();
  expect(result.materials).toEqual([]);
  expect(result.restricted).toBe(true);
  expect(JSON.stringify(result)).not.toContain('个人记忆');
});
it('rejects membership revocation and history-window restrictions before reading calls', async () => {
  const f = await fixture();
  const member = [...f.core.memberships.values()][0]!;
  member.historyGrant = false;
  member.historyFromInputSeq = 2;
  await expect(f.read()).rejects.toThrow('memory_call_denied');
  expect(f.ledger.loadCorrelations).not.toHaveBeenCalled();
  member.historyGrant = true;
  member.status = 'removed';
  await expect(f.read()).rejects.toThrow('memory_call_denied');
});
it('rechecks source rights and session membership during the read', async () => {
  const f = await fixture();
  f.authorizeHistory.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await expect(f.read()).rejects.toThrow('memory_call_changed');
  f.authorizeHistory.mockImplementationOnce(async () => {
    [...f.core.memberships.values()][0]!.status = 'removed';
    return true;
  });
  await expect(f.read()).rejects.toThrow('memory_call_denied');
});
it('rejects modified digests and replaced inputs; distinguishes prepared and missing history', async () => {
  const f = await fixture();
  const call = f.call();
  f.setCall({
    ...call,
    modelInput: { ...call.modelInput!, entry: { ...call.modelInput!.entry!, phase: 'prepared' } }
  });
  expect((await f.read()).state).toBe('prepared');
  const { modelInput: _input, ...withoutInput } = call;
  f.setCall(withoutInput);
  expect((await f.read()).state).toBe('unrecorded');
  f.setCall({ ...call, modelInput: { ...call.modelInput!, requestDigest: 'corrupt' } });
  await expect(f.read()).rejects.toThrow('memory_call_invalid');
  f.setCall(call);
  f.ledger.loadCorrelations
    .mockResolvedValueOnce([call])
    .mockResolvedValueOnce([{ ...call, attemptId: newEntityId() }]);
  await expect(f.read()).rejects.toThrow('memory_call_changed');
});
it('rejects foreign or duplicate replacement projection results and plugin unload', async () => {
  const f = await fixture();
  const rows = await f.sessions.readItemEvidence(f.actor, f.sessionId, [f.itemId]);
  vi.spyOn(f.sessions, 'readItemEvidence')
    .mockResolvedValueOnce([rows[0]!, rows[0]!])
    .mockResolvedValueOnce([{ ...rows[0]!, sessionId: newEntityId() }]);
  await expect(f.read()).rejects.toThrow('memory_call_denied');
  await expect(f.read()).rejects.toThrow('memory_call_denied');
  const service = f.ctx.get('memoryCalls')!;
  await f.fiber.dispose();
  await expect(service.read(f.actor, f.sessionId, f.itemId)).rejects.toThrow();
});

it('keeps a source outage distinct from a denied or empty memory result', async () => {
  const f = await fixture();
  f.authorizeHistory.mockRejectedValueOnce(new Error('database disconnected'));
  await expect(f.read()).rejects.toThrow('memory_call_unavailable');
});

it('reads a committed memory call before a separate items request advances the projection', async () => {
  const f = await fixture(false);
  expect(await f.read()).toMatchObject({
    state: 'entered',
    restricted: false,
    materials: [expect.objectContaining({ text: '历史原文' })]
  });
});

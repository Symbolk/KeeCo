import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import {
  SqliteRunStore,
  buildExecutionBinding,
  readRemoteRunContinuation,
  readRemoteRunContinuationRef,
  remoteRunContinuationReference,
  sealRemoteRunContinuation,
  type RemoteRunContinuationBody
} from '@keeco/agent-runtime';

// Protocol/persistence fixtures only. The ordinary native Session path remains
// covered by peer-run-continuation-native with its complete real host binding.
async function isolated(
  sourceCount: number,
  check: (value: Awaited<ReturnType<typeof fixture>>) => Promise<void>
) {
  const root = await mkdtemp(join(tmpdir(), 'keeco-continuation-capacity-'));
  const db = await SqliteDatabase.open(join(root, 'owner.sqlite'));
  try {
    await check(await fixture(db, sourceCount));
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
}
async function fixture(db: SqliteDatabase, sourceCount: number) {
  const store = await SqliteRunStore.open(db);
  const runId = newEntityId(),
    tenantId = newEntityId(),
    userId = newEntityId(),
    sessionId = newEntityId();
  const principal = {
    tenantId,
    workspaceId: 'local',
    subject: { kind: 'user' as const, id: userId },
    source: 'trusted-local' as const,
    delegatedBy: null
  };
  const capabilities = Array.from({ length: sourceCount }, (_, i) =>
    `test.${String(i).padStart(4, '0')}.`.padEnd(120, 'x')
  );
  const budget = { maxCalls: 5, maxAttemptsPerCall: 1, runDeadlineMs: 60000 };
  const binding = buildExecutionBinding({
    principal,
    agent: null,
    model: null,
    tools: capabilities.map((capability) => ({
      capability,
      capabilityVersion: '1.0.0',
      plugin: null,
      operations: []
    })),
    skills: [],
    budget,
    targetRequirements: { networkPolicy: null, deploymentTarget: null, sandboxProvider: null },
    compilerVersion: 'execution-binding-compiler/v1'
  });
  await store.submitRun({
    runId,
    taskId: newEntityId(),
    tenantId,
    workspaceId: 'local',
    authority: 'local',
    idempotencyKey: runId,
    idempotencyDigest: runId,
    prompt: 'original request',
    tools: capabilities,
    binding,
    principal,
    history: null,
    budget,
    now: new Date()
  });
  // Link the isolated ledger to its source Session; do not mutate the binding.
  await db.query('UPDATE agent_runs SET session_id=? WHERE id=?', [sessionId, runId]);
  await store.cancelRun(runId, new Date());
  const targetDeviceId = newEntityId();
  const input = {
    runId,
    tenantId,
    userId,
    sourceDeviceId: newEntityId(),
    targetDeviceId,
    sourceGrantId: newEntityId(),
    targetScope: `device:${targetDeviceId}:${newEntityId()}`,
    targetCapabilities: [] as string[],
    delegationId: newEntityId(),
    history: [{ role: 'input' as const, text: 'original history', inputId: newEntityId() }],
    maxCalls: 3,
    deadlineAt: Date.now() + 30000
  };
  return { db, store, runId, sessionId, input, capabilities, binding };
}

it.each([256, 257, 512])(
  'seals the exact selected target intersection from %i source capabilities without altering the source',
  async (sourceCount) => {
    await isolated(sourceCount, async ({ db, store, runId, input, capabilities, binding }) => {
      const before = await store.getWorkingSnapshot(runId);
      // Select the LAST 32, in reverse target order: this must not truncate to a prefix.
      input.targetCapabilities = capabilities.slice(-32).reverse();
      const sealed = await store.sealRemoteContinuation(input);
      expect(sealed.capabilities).toEqual(capabilities.slice(-32));
      expect((await store.getRun(runId))!.binding).toEqual(binding);
      expect(await store.getWorkingSnapshot(runId)).toEqual(before);
      expect(sealed.history).toEqual(input.history);
      const reference = remoteRunContinuationReference(sealed);
      expect(reference.capabilities).toEqual(sealed.capabilities);
      expect(Buffer.byteLength(JSON.stringify(reference))).toBeLessThan(8192);
      // Later target expansion cannot renew an already sealed transfer's authority.
      const priorBytes = (
        await db.query('SELECT state FROM agent_checkpoints WHERE id=?', [sealed.checkpointId])
      ).rows[0]!.state;
      expect(
        await store.sealRemoteContinuation({
          ...input,
          targetCapabilities: capabilities.slice(0, 32)
        })
      ).toEqual(sealed);
      expect(
        (await db.query('SELECT state FROM agent_checkpoints WHERE id=?', [sealed.checkpointId]))
          .rows[0]!.state
      ).toBe(priorBytes);
    });
  }
);

it.each([
  { targetCapabilities: [] },
  { targetCapabilities: ['test.not.in.source'] },
  { targetCapabilities: ['duplicate', 'duplicate'] }
])('does not manufacture source authority for target %j', async ({ targetCapabilities }) => {
  await isolated(257, async ({ store, input, capabilities }) => {
    const sealed = await store.sealRemoteContinuation({ ...input, targetCapabilities });
    expect(sealed.capabilities).toEqual([]);
    expect(
      (await store.getRun(input.runId))!.binding!.tools.map((tool) => tool.capability)
    ).toEqual(capabilities);
  });
});

it('rejects a missing, oversized or malformed explicit target ceiling before creating a checkpoint', async () => {
  await isolated(257, async ({ db, store, input, capabilities }) => {
    for (const targetCapabilities of [
      undefined,
      capabilities.slice(0, 33),
      [''],
      ['x'.repeat(121)]
    ]) {
      await expect(
        store.sealRemoteContinuation({
          ...input,
          targetCapabilities: targetCapabilities as string[]
        })
      ).rejects.toThrow();
      expect((await db.query('SELECT id FROM agent_checkpoints')).rows).toEqual([]);
    }
    const sealed = await store.sealRemoteContinuation({
      ...input,
      targetCapabilities: [capabilities[256]!, capabilities[256]!, 'test.not.in.source']
    });
    expect(sealed.capabilities).toEqual([capabilities[256]]);
  });
});

it('reads an original 256-capability v1 seal without rewriting its bytes or digest, and refuses version/digest tampering', async () => {
  await isolated(256, async ({ db, store, input, sessionId, capabilities }) => {
    // Historical v1 fact, authored with the unchanged old wire contract. New
    // store seals above always require the max32 target; this is NOT that path.
    const legacy = sealRemoteRunContinuation({
      version: 'sealed-remote-continuation-v1',
      checkpointId: newEntityId(),
      sourceRunId: input.runId,
      sourceSessionId: sessionId,
      sourceGrantId: input.sourceGrantId,
      sourceDeviceId: input.sourceDeviceId,
      targetDeviceId: input.targetDeviceId,
      targetScope: input.targetScope,
      delegationId: input.delegationId,
      sealedAt: new Date().toISOString(),
      prompt: 'original request',
      history: input.history,
      receipts: [],
      adoptedInputs: [],
      capabilities,
      maxCalls: 3,
      maxAttemptsPerCall: 1,
      deadlineAt: input.deadlineAt
    });
    const bytes = JSON.stringify(legacy);
    await db.query(
      'INSERT INTO agent_checkpoints(id,run_id,generation,state,reason,created_at) VALUES(?,?,?,?,?,?)',
      [legacy.checkpointId, input.runId, 0, bytes, legacy.version, legacy.sealedAt]
    );
    expect(await store.sealRemoteContinuation(input)).toEqual(legacy);
    expect(
      (await db.query('SELECT state FROM agent_checkpoints WHERE id=?', [legacy.checkpointId]))
        .rows[0]!.state
    ).toBe(bytes);
    expect(readRemoteRunContinuation(JSON.parse(bytes))).toEqual(legacy);
    const reference = remoteRunContinuationReference(legacy);
    expect(readRemoteRunContinuationRef(reference)).toEqual(reference);
    expect(() => readRemoteRunContinuation({ ...legacy, capabilities: [] })).toThrow(
      'digest_mismatch'
    );
    expect(() =>
      readRemoteRunContinuation({ ...legacy, version: 'sealed-remote-continuation-v2' })
    ).toThrow();
    expect(() =>
      readRemoteRunContinuationRef({ ...reference, version: 'sealed-remote-continuation-ref-v2' })
    ).toThrow();
    expect(() =>
      readRemoteRunContinuation({ ...legacy, capabilities: [...capabilities, 'test.extra'] })
    ).toThrow();
    await expect(
      store.sealRemoteContinuation({ ...input, delegationId: newEntityId() })
    ).rejects.toThrow('already_sealed');
  });
});

it('keeps the 32MiB canonical material bound independent of the small control reference', async () => {
  await isolated(257, async ({ store, input }) => {
    const { digest: _digest, ...body } = await store.sealRemoteContinuation(input);
    const material: RemoteRunContinuationBody = {
      ...body,
      history: [{ role: 'summary', inputId: null, text: 'x'.repeat(32 * 1024 * 1024 - 4096) }]
    };
    const sealed = sealRemoteRunContinuation(material);
    expect(Buffer.byteLength(JSON.stringify(sealed))).toBeLessThan(32 * 1024 * 1024);
    expect(Buffer.byteLength(JSON.stringify(remoteRunContinuationReference(sealed)))).toBeLessThan(
      4096
    );
    expect(() =>
      sealRemoteRunContinuation({
        ...material,
        history: [{ role: 'summary', inputId: null, text: 'x'.repeat(32 * 1024 * 1024) }]
      })
    ).toThrow('run_continuation_material_required');
  });
});

it('retains the original summary reference in sealed continuation history', async () => {
  await isolated(1, async ({ store, input, sessionId }) => {
    const summarySource = {
      sessionId,
      itemId: 'compaction:1',
      fingerprint: 'view-sha256:original-summary-item'
    };
    const sealed = await store.sealRemoteContinuation({
      ...input,
      history: [{ role: 'summary', inputId: null, text: 'Original summary', summarySource }]
    });
    expect(readRemoteRunContinuation(sealed).history[0]).toEqual({
      role: 'summary',
      inputId: null,
      text: 'Original summary',
      summarySource
    });
  });
});

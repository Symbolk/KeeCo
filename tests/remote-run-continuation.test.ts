import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import {
  SqliteRunStore,
  AgentRunService,
  readRemoteRunContinuation,
  remoteRunContinuationReference
} from '@keeco/agent-runtime';

it('seals one stopped predecessor to one order and refuses unresolved dispatch, mutation and budget expansion', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-continuation-'));
  const db = await SqliteDatabase.open(join(root, 'owner.sqlite'));
  try {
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
    await store.submitRun({
      runId,
      taskId: newEntityId(),
      tenantId,
      workspaceId: 'local',
      authority: 'local',
      idempotencyKey: 'predecessor',
      idempotencyDigest: 'fixture',
      prompt: 'continue the exact request ' + '材料'.repeat(12000),
      tools: [],
      binding: null,
      principal,
      history: null,
      budget: { maxCalls: 5, maxAttemptsPerCall: 1, runDeadlineMs: 60000 },
      now: new Date()
    });
    // Fixture supplies the original Session binding without admitting executable work.
    await db.query('UPDATE agent_runs SET session_id=? WHERE id=?', [sessionId, runId]);
    const input = {
      runId,
      tenantId,
      userId,
      sourceDeviceId: newEntityId(),
      targetDeviceId: newEntityId(),
      sourceGrantId: newEntityId(),
      targetScope: 'device:fixture',
      targetCapabilities: [],
      delegationId: newEntityId(),
      history: [],
      maxCalls: 10,
      deadlineAt: Date.now() + 30000
    };
    await expect(store.sealRemoteContinuation(input)).rejects.toThrow('not_stopped');
    await store.cancelRun(runId, new Date());
    await db.query("UPDATE agent_runs SET execution_kind='harness' WHERE id=?", [runId]);
    const callId = newEntityId();
    await db.query(
      "INSERT INTO agent_call_correlations(run_id,call_id,attempt_id,provider_or_tool,kind,dispatch_state,intent_recorded_at) VALUES(?,?,?,'external.operation','tool','external-unknown',?)",
      [runId, callId, newEntityId(), new Date().toISOString()]
    );
    await expect(store.sealRemoteContinuation(input)).rejects.toThrow('reconciliation_required');
    await db.query(
      "UPDATE agent_call_correlations SET dispatch_state='refused',receipt=?,receipt_recorded_at=? WHERE run_id=?",
      [JSON.stringify({ outcome: 'refused' }), new Date().toISOString(), runId]
    );
    const first = await store.sealRemoteContinuation(input);
    expect(first.sourceRunId).toBe(runId);
    expect(Buffer.byteLength(JSON.stringify(first))).toBeGreaterThan(32768);
    expect(Buffer.byteLength(JSON.stringify(remoteRunContinuationReference(first)))).toBeLessThan(
      4096
    );
    expect(remoteRunContinuationReference(first)).not.toHaveProperty('prompt');
    expect(first.receipts[0]?.status).toBe('refused');
    expect(
      await store.sealRemoteContinuation({ ...input, deadlineAt: Date.now() + 100000 })
    ).toEqual(first);
    expect(first.deadlineAt).toBe(input.deadlineAt);
    expect(first.maxCalls).toBe(5);
    expect((await db.query('SELECT count(*) AS n FROM agent_checkpoints')).rows[0]?.n).toBe(1);
    expect(() => readRemoteRunContinuation({ ...first, maxCalls: 6 })).toThrow('digest_mismatch');
    await expect(
      store.sealRemoteContinuation({ ...input, targetDeviceId: newEntityId() })
    ).rejects.toThrow('already_sealed');
    expect(await store.rewindRun(runId, first.checkpointId, new Date())).toEqual({
      outcome: 'rejected',
      reason: 'terminal'
    });
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});

it('binds target-owned media to the original Run idempotency ledger', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-run-media-'));
  const db = await SqliteDatabase.open(join(root, 'owner.sqlite'));
  try {
    const store = await SqliteRunStore.open(db);
    const service = new AgentRunService({
      store,
      targets: [],
      authority: 'isolated',
      scope: { tenantId: newEntityId(), workspaceId: 'local' }
    });
    const input = {
      idempotencyKey: 'fixed-materials',
      prompt: 'read the authorized material',
      tools: []
    };
    const materialParts = [
      {
        type: 'image' as const,
        source: {
          kind: 'attachment' as const,
          attachmentId: newEntityId(),
          mediaType: 'image/png',
          digest: 'sha256:' + 'a'.repeat(64)
        }
      }
    ];
    const first = await service.submit(input, { principal: null, materialParts });
    expect(first.outcome).toBe('created');
    expect((await service.submit(input, { principal: null, materialParts })).outcome).toBe(
      'duplicate'
    );
    expect(
      (
        await service.submit(input, {
          principal: null,
          materialParts: [
            {
              ...materialParts[0]!,
              source: { ...materialParts[0]!.source, digest: 'sha256:' + 'b'.repeat(64) }
            }
          ]
        })
      ).outcome
    ).toBe('conflict');
    if (first.outcome !== 'created') throw new Error('media run not created');
    expect((await store.getRun(first.run.id))?.input.materialParts).toEqual(materialParts);
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});

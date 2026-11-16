import { expect } from 'vitest';
import {
  cancelledStreamedReadReceipt,
  type RunLedgerPort,
  type SessionOwnershipRecord
} from '@keeco/harness';

/** Exercise the same holder takeover transaction in the two production ledger implementations. */
export async function checkStreamedReadTakeover(
  ledger: RunLedgerPort,
  ownership: SessionOwnershipRecord,
  parent: { modelCallId: string; requestDigest: string }
) {
  const read = {
    ownership,
    callId: 'tool:read',
    attemptId: `tool:${ownership.runId}:read`,
    providerOrTool: 'agent.capabilities',
    kind: 'tool' as const,
    intent: {
      streamedRead: parent,
      executionPin: { capability: 'agent.capabilities' },
      sideEffect: 'none' as const,
      schemaDigest: 'sha256:' + 'a'.repeat(64),
      arguments: {}
    }
  };
  expect((await ledger.beginDispatch(read)).state).toBe('new');
  const other = {
    ...read,
    callId: 'tool:unrelated',
    attemptId: `tool:${ownership.runId}:unrelated`,
    intent: {
      ...read.intent,
      streamedRead: { ...parent, requestDigest: 'sha256:' + '0'.repeat(64) }
    }
  };
  expect((await ledger.beginDispatch(other)).state).toBe('new');
  const original = (await ledger.loadCorrelations(ownership.runId, [parent.modelCallId]))[0]!;
  await ledger.recordReceipt(
    { ...original, writerFence: ownership.writerFence },
    {
      outcome: 'succeeded',
      result: {
        text: '',
        reasoning: '',
        toolCalls: [{ id: 'read', name: read.providerOrTool, arguments: '{}' }],
        finish: { kind: 'tool-calls' }
      }
    }
  );
  await ledger.releaseWriter(ownership);
  const claim = await ledger.claimQueuedRun(ownership);
  if (!claim.claimed) throw new Error('expected replacement writer');
  const recovered = { ...ownership, writerFence: claim.fence };
  const rows = await ledger.loadCorrelations(ownership.runId);
  expect(rows.find((row) => row.callId === read.callId)).toMatchObject({
    writerFence: ownership.writerFence,
    attemptId: read.attemptId,
    runtimeCallId: 'read',
    dispatchState: 'completed',
    receipt: cancelledStreamedReadReceipt()
  });
  expect(rows.find((row) => row.callId === other.callId)?.dispatchState).toBe('external-unknown');
  expect(await ledger.beginDispatch({ ...read, ownership: recovered, replayOnly: true })).toEqual({
    state: 'completed',
    receipt: cancelledStreamedReadReceipt()
  });
}

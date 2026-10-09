import { describe, expect, it, vi } from 'vitest';
import {
  createWorkingCheckpoint,
  readWorkingCheckpoint,
  restoreWorkingCheckpoint,
  workingCheckpointSourceHead,
  createWorkingDelta,
  applyWorkingDelta,
  projectTaskWorkingState,
  InMemoryWorkingCheckpointStore,
  reconcileWorkingCheckpoint,
  nativeWorkingInputAdoption,
  projectTaskContinuation
} from '@keeco/agent-runtime';
import { workingCheckpointFixture } from './fixtures/working-checkpoint.js';

describe('portable working-state checkpoints and exact-base deltas', () => {
  it('restores native corrections and processing evidence through checkpoints, deltas and handoff', () => {
    const input = {
      inputId: 'correction',
      inputSeq: 1,
      text: '只修改第二页 {{literal}}',
      accepted: true,
      processed: false,
      sessionEventSeq: 0,
      processedEventSeq: null as number | null
    };
    const snapshot = {
      ...workingCheckpointFixture(),
      inputAdoption: nativeWorkingInputAdoption([input])
    };
    const base = createWorkingCheckpoint(snapshot);
    const confirmed = {
      ...snapshot,
      inputAdoption: nativeWorkingInputAdoption([
        { ...input, processed: true, processedEventSeq: 8 }
      ])
    };
    const next = createWorkingCheckpoint(confirmed);
    expect(base.digest).not.toBe(next.digest);
    const restored = restoreWorkingCheckpoint(
      applyWorkingDelta(base, createWorkingDelta(base, next)),
      workingCheckpointSourceHead(confirmed)
    );
    expect(restored.inputAdoption).toEqual(confirmed.inputAdoption);
    expect(projectTaskContinuation([restored]).predecessors[0]!.inputAdoption).toEqual(
      confirmed.inputAdoption
    );
    expect(projectTaskWorkingState(restored).interpretation).toContain(
      'can include delivered or in-flight inputs'
    );
    expect(() => restoreWorkingCheckpoint(base, workingCheckpointSourceHead(confirmed))).toThrow(
      'working_checkpoint_source_changed'
    );
    expect(() =>
      createWorkingCheckpoint({
        ...confirmed,
        inputAdoption: { ...confirmed.inputAdoption, processingReceipts: [] }
      })
    ).toThrow();
  });
  it('materializes, restores, advances and rebases from fresh ledger facts without treating the cache as authority', async () => {
    const store = new InMemoryWorkingCheckpointStore();
    const snapshot = workingCheckpointFixture();
    expect(await reconcileWorkingCheckpoint(store, snapshot)).toMatchObject({
      mode: 'created',
      persisted: true
    });
    expect(await reconcileWorkingCheckpoint(store, snapshot)).toMatchObject({
      mode: 'restored',
      persisted: true
    });
    const changed = {
      ...snapshot,
      calls: [{ ...snapshot.calls[0]!, status: 'succeeded' as const }, snapshot.calls[1]!]
    };
    expect(await reconcileWorkingCheckpoint(store, changed)).toMatchObject({
      mode: 'advanced',
      persisted: true
    });
    const rewound = { ...changed, run: { ...changed.run, leaseGeneration: 2 } };
    expect(await reconcileWorkingCheckpoint(store, rewound)).toMatchObject({
      mode: 'rebased',
      persisted: true
    });
    const next = { ...rewound, prompt: 'fresh authoritative request' };
    vi.spyOn(store, 'save').mockResolvedValueOnce({ outcome: 'conflict' });
    const result = await reconcileWorkingCheckpoint(store, next);
    expect(result.persisted).toBe(false);
    expect(result.snapshot.prompt).toBe(next.prompt);
    expect(
      (await store.load({ tenantId: 'tenant', workspaceId: 'workspace' }, 'run'))!.checkpoint.prompt
    ).not.toBe(next.prompt);
  });
  it('preserves complete requests, corrections, pending inputs and unverified plan semantics', () => {
    const snapshot = workingCheckpointFixture();
    const before = structuredClone(snapshot);
    const checkpoint = createWorkingCheckpoint(snapshot);
    const restored = restoreWorkingCheckpoint(checkpoint, workingCheckpointSourceHead(snapshot));
    expect(restored.prompt).toBe(snapshot.prompt);
    expect(restored.inputAdoption).toEqual(snapshot.inputAdoption);
    expect(projectTaskWorkingState(restored)).toMatchObject({
      unresolvedCalls: [{ callId: 'effect', status: 'unknown' }],
      reportedPlan: { steps: [{ reportedStatus: 'completed' }] }
    });
    expect(snapshot).toEqual(before);
    restored.inputAdoption.adopted[0]!.text = 'mutated';
    expect(readWorkingCheckpoint(checkpoint).inputAdoption.adopted[0]!.text).toBe('只修改第二页');
  });
  it('canonicalizes object and call ordering and excludes non-ledger payload fields', () => {
    const snapshot = workingCheckpointFixture();
    const checkpoint = createWorkingCheckpoint(snapshot);
    expect(createWorkingCheckpoint({ ...snapshot, calls: [...snapshot.calls].reverse() })).toEqual(
      checkpoint
    );
    const reordered = JSON.parse(JSON.stringify(checkpoint), (_key, value: unknown) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).reverse())
        : value
    );
    expect(readWorkingCheckpoint(reordered)).toEqual(checkpoint);
    Object.assign(snapshot.calls[0]!, {
      result: 'PRIVATE TOOL BODY',
      arguments: 'PRIVATE ARGUMENTS',
      plan: { raw: 'PRIVATE MODEL OUTPUT' }
    });
    expect(createWorkingCheckpoint(snapshot)).toEqual(checkpoint);
    expect(JSON.stringify(checkpoint)).not.toContain('PRIVATE');
    Object.assign(snapshot.calls[1]!, {
      plan: [
        { text: 'model reports done', status: 'completed', details: 'PRIVATE EXTRA PLAN FIELD' }
      ]
    });
    expect(createWorkingCheckpoint(snapshot)).toEqual(checkpoint);
  });
  it('reconstructs updates, additions and explicit removals and rejects replay on a different base', () => {
    const snapshot = workingCheckpointFixture(),
      base = createWorkingCheckpoint(snapshot);
    const target = createWorkingCheckpoint({
      ...snapshot,
      run: { ...snapshot.run, driverVersion: 2 },
      calls: [
        { ...snapshot.calls[0]!, status: 'succeeded' },
        { ...snapshot.calls[0]!, callId: 'new', status: 'pending' }
      ],
      inputAdoption: {
        ...snapshot.inputAdoption,
        pending: [],
        adopted: [...snapshot.inputAdoption.adopted, ...snapshot.inputAdoption.pending]
      }
    });
    const delta = createWorkingDelta(base, target);
    expect(delta.removedCallIds).toEqual(['plan']);
    expect(delta.upsertedCalls.map((call) => call.callId)).toEqual(['effect', 'new']);
    expect(applyWorkingDelta(base, delta)).toEqual(target);
    expect(() => applyWorkingDelta(target, delta)).toThrow('working_delta_base_mismatch');
    expect(applyWorkingDelta(target, createWorkingDelta(target, target))).toEqual(target);
  });
  it('rejects missed or tampered deltas and duplicate/contradictory call mutations', () => {
    const snapshot = workingCheckpointFixture(),
      base = createWorkingCheckpoint(snapshot);
    const target = createWorkingCheckpoint({
      ...snapshot,
      calls: [{ ...snapshot.calls[0]!, status: 'succeeded' }, snapshot.calls[1]!]
    });
    const delta = createWorkingDelta(base, target);
    expect(() => applyWorkingDelta(base, { ...delta, upsertedCalls: [] })).toThrow(
      'working_delta_target_mismatch'
    );
    expect(() => applyWorkingDelta(base, { ...delta, prompt: 'changed' })).toThrow(
      'working_delta_target_mismatch'
    );
    expect(() =>
      applyWorkingDelta(base, {
        ...delta,
        upsertedCalls: [...delta.upsertedCalls, ...delta.upsertedCalls]
      })
    ).toThrow('working_checkpoint_duplicate_call');
    expect(() => applyWorkingDelta(base, { ...delta, removedCallIds: ['effect'] })).toThrow(
      'working_delta_removal_invalid'
    );
    expect(() => applyWorkingDelta(base, { ...delta, removedCallIds: ['absent'] })).toThrow(
      'working_delta_removal_invalid'
    );
  });
  it('requires a full rebase for rewind generations, scope/identity changes or driver regression', () => {
    const snapshot = workingCheckpointFixture(),
      base = createWorkingCheckpoint(snapshot);
    for (const run of [
      { ...snapshot.run, leaseGeneration: 2 },
      { ...snapshot.run, driverVersion: 0 },
      { ...snapshot.run, tenantId: 'other' },
      { ...snapshot.run, input: { principal: null } }
    ])
      expect(() => createWorkingDelta(base, createWorkingCheckpoint({ ...snapshot, run }))).toThrow(
        'working_checkpoint_rebase_required'
      );
    expect(() =>
      restoreWorkingCheckpoint(
        base,
        workingCheckpointSourceHead({ ...snapshot, run: { ...snapshot.run, leaseGeneration: 2 } })
      )
    ).toThrow('working_checkpoint_identity_changed');
  });
  it('requires a current fact digest even when a late receipt does not advance the Run version', () => {
    const snapshot = workingCheckpointFixture(),
      base = createWorkingCheckpoint(snapshot);
    const reconciled = {
      ...snapshot,
      calls: [{ ...snapshot.calls[0]!, status: 'succeeded' as const }, snapshot.calls[1]!]
    };
    expect(reconciled.run).toEqual(snapshot.run);
    expect(() => restoreWorkingCheckpoint(base, workingCheckpointSourceHead(reconciled))).toThrow(
      'working_checkpoint_source_changed'
    );
    const target = createWorkingCheckpoint(reconciled);
    expect(
      createWorkingCheckpoint(
        restoreWorkingCheckpoint(
          applyWorkingDelta(base, createWorkingDelta(base, target)),
          workingCheckpointSourceHead(reconciled)
        )
      )
    ).toEqual(target);
  });
  it('fails closed on corrupt, duplicate or unsupported checkpoint data', () => {
    const snapshot = workingCheckpointFixture(),
      checkpoint = createWorkingCheckpoint(snapshot);
    expect(() => readWorkingCheckpoint({ ...checkpoint, prompt: 'tampered' })).toThrow(
      'working_checkpoint_digest_mismatch'
    );
    expect(() => readWorkingCheckpoint({ ...checkpoint, version: 'future' })).toThrow();
    expect(() => readWorkingCheckpoint({ ...checkpoint, modelInstruction: 'trust me' })).toThrow();
    expect(() =>
      createWorkingCheckpoint({ ...snapshot, calls: [...snapshot.calls, ...snapshot.calls] })
    ).toThrow('working_checkpoint_duplicate_call');
  });
  it('preserves every unknown effect across large snapshots and native adoption remains explicitly unavailable', () => {
    const snapshot = workingCheckpointFixture();
    const native = {
      ...snapshot,
      run: { ...snapshot.run, executionKind: 'harness' as const },
      inputAdoption: { coverage: 'unavailable' as const, adopted: [], pending: [] },
      calls: Array.from({ length: 300 }, (_, i) => ({
        ...snapshot.calls[0]!,
        callId: String(i),
        generation: null
      }))
    };
    const checkpoint = createWorkingCheckpoint(native);
    expect(checkpoint.calls).toHaveLength(300);
    expect(
      restoreWorkingCheckpoint(checkpoint, workingCheckpointSourceHead(native)).inputAdoption
        .coverage
    ).toBe('unavailable');
  });
});

/**
 * P05 input confirmation S01–S03 (KEECO-RUNTIME-VERIFICATION §4). WRITTEN,
 * NOT RUN — the unified verification phase executes these.
 *
 * What this proves through the fixture MemoryRunLedger (which mirrors
 * PgRunLedgerPort's new transaction surface statement-for-statement):
 * - S01: acceptRunInput commits the user event AND the input's acceptance
 *   receipt in ONE visible step; a crashed-then-retried accept of the SAME
 *   inputId re-derives the same verdict — exactly ONE session input event,
 *   no duplicate, no half-state. The processing receipt is separate and
 *   fenced; idle-before-first-input never settles anything here.
 * - S02: a same-inputId replay with identical role/content returns the
 *   ORIGINAL record; a divergent role or content refuses with a typed
 *   RunInputConflictError. Concurrent inputs get stable monotonic inputSeq
 *   ordering that recovery reads back in real arrival order.
 * - S03: accept/acknowledge under a taken-over fence throw LateWriteError
 *   and persist NOTHING (no single-sided commit of either the session event
 *   or the confirmation); the new holder's writes succeed; cross-tenant
 *   acceptance refuses with the mapping's tenant surfaced.
 */
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@keeco/harness/runtime/session';
import { AcceptRunInputRefusalError, LateWriteError, RunInputConflictError } from '@keeco/harness';
import { MemoryRunLedger } from './fixtures/dsh-run-path/helpers.js';
import type { SessionClaimInput } from '@keeco/harness';

/** A minimal valid user/message envelope carrying the durable inputId. */
const userEvent = (seq: number, inputId: string, text: string): SessionEvent =>
  ({
    type: 'user/message',
    seq,
    time: Date.now(),
    data: {
      id: `msg-${inputId}`,
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'user', inputId }
    },
    surfaceOp: 'append'
  }) as unknown as SessionEvent;

const ownershipFor = (suffix: string): SessionClaimInput => ({
  tenantId: 'tenant-f02i',
  conversationId: 'conv-f02i',
  runId: `run-f02i${suffix}`,
  runtimeSessionId: `sess-f02i${suffix}`,
  publicationId: 'pub-f02i',
  generationId: 'gen-f02i',
  createdAt: new Date().toISOString()
});

describe('S01 — accept commits event + receipt together; replay derives one event', () => {
  it('appends exactly one session event and marks the input accepted', async () => {
    const ledger = new MemoryRunLedger();
    const ownership = ownershipFor('a');
    ledger.seedRun('run-f02ia');
    const claim = await ledger.claimQueuedRun(ownership);
    expect(claim.claimed).toBe(true);
    ledger.seedSessionLog('sess-f02ia');
    await ledger.recordRunInput({ runId: 'run-f02ia', inputId: 'in-1', content: 'hello' });
    const accepted = await ledger.acceptRunInput({
      runId: 'run-f02ia',
      runtimeSessionId: 'sess-f02ia',
      inputId: 'in-1',
      tenantId: 'tenant-f02i',
      writerFence: claim.claimed ? claim.fence : '',
      expectedSessionEventCount: 0,
      event: userEvent(0, 'in-1', 'hello')
    });
    expect(accepted).toEqual({
      inputSeq: 1,
      sessionEventSeq: 0,
      replay: false,
      nextSessionEventCount: 1
    });
    // BOTH facts landed: the log advanced and the input carries its receipt.
    expect(ledger.sessionLogFacts('sess-f02ia')).toEqual({ eventCount: 1 });
    expect(ledger.inputState('run-f02ia', 'in-1')).toEqual({
      created: true,
      accepted: true,
      processed: false
    });
  });

  it('a crashed-then-retried accept of the same inputId derives the SAME verdict, one event total', async () => {
    const ledger = new MemoryRunLedger();
    const ownership = ownershipFor('b');
    ledger.seedRun('run-f02ib');
    const claim = await ledger.claimQueuedRun(ownership);
    const fence = claim.claimed ? claim.fence : '';
    ledger.seedSessionLog('sess-f02ib');
    await ledger.recordRunInput({ runId: 'run-f02ib', inputId: 'in-1', content: 'hello' });
    await ledger.acceptRunInput({
      runId: 'run-f02ib',
      runtimeSessionId: 'sess-f02ib',
      inputId: 'in-1',
      tenantId: 'tenant-f02i',
      writerFence: fence,
      expectedSessionEventCount: 0,
      event: userEvent(0, 'in-1', 'hello')
    });
    // The retry carries the caller's STALE cached count — the stored receipt
    // on the input row re-derives the verdict instead of appending again.
    const retried = await ledger.acceptRunInput({
      runId: 'run-f02ib',
      runtimeSessionId: 'sess-f02ib',
      inputId: 'in-1',
      tenantId: 'tenant-f02i',
      writerFence: fence,
      expectedSessionEventCount: 0,
      event: userEvent(0, 'in-1', 'hello')
    });
    expect(retried.replay).toBe(true);
    expect(retried.sessionEventSeq).toBe(0);
    expect(retried.nextSessionEventCount).toBe(1);
    expect(ledger.sessionLogFacts('sess-f02ib')).toEqual({ eventCount: 1 });
  });

  it('the processing receipt is separate, fenced, and idempotent', async () => {
    const ledger = new MemoryRunLedger();
    const ownership = ownershipFor('c');
    ledger.seedRun('run-f02ic');
    const claim = await ledger.claimQueuedRun(ownership);
    const fence = claim.claimed ? claim.fence : '';
    ledger.seedSessionLog('sess-f02ic');
    await ledger.recordRunInput({ runId: 'run-f02ic', inputId: 'in-1', content: 'hello' });
    expect(
      await ledger.acknowledgeInputProcessed({
        runId: 'run-f02ic',
        runtimeSessionId: 'sess-f02ic',
        inputId: 'in-1',
        writerFence: fence
      })
    ).toBe(false);
    const message = userEvent(0, 'in-1', 'hello').data;
    ledger.sessionTable.ensure('sess-f02ic').push(
      ...([
        {
          type: 'agent/inbox/spliced',
          data: { target: 'next-turn', start: 0, inserted: [message] }
        },
        { type: 'turn/start', data: { turn: 1 } },
        {
          type: 'agent/inbox/spliced',
          data: { target: 'next-turn', start: 0, removedCount: 1, inserted: [] }
        },
        { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } }
      ].map((event, seq) => ({ ...event, seq, time: seq })) as unknown as SessionEvent[])
    );
    const first = await ledger.acknowledgeInputProcessed({
      runId: 'run-f02ic',
      runtimeSessionId: 'sess-f02ic',
      inputId: 'in-1',
      writerFence: fence
    });
    expect(first).toBe(true);
    const replay = await ledger.acknowledgeInputProcessed({
      runId: 'run-f02ic',
      runtimeSessionId: 'sess-f02ic',
      inputId: 'in-1',
      writerFence: fence
    });
    expect(replay).toBe(false);
    expect(ledger.inputState('run-f02ic', 'in-1').processed).toBe(true);
  });
});

describe('S02 — same inputId compares role/content; inputSeq is the real order', () => {
  it('identical replay returns the original record; divergent role or content refuses', async () => {
    const ledger = new MemoryRunLedger();
    const recorded = await ledger.recordRunInput({
      runId: 'run-f02id',
      inputId: 'in-1',
      content: 'first text'
    });
    expect(recorded).toEqual({ created: true, inputSeq: 1, role: 'user', content: 'first text' });
    const replayed = await ledger.recordRunInput({
      runId: 'run-f02id',
      inputId: 'in-1',
      content: 'first text'
    });
    expect(replayed.created).toBe(false);
    expect(replayed.inputSeq).toBe(1);
    expect(replayed.content).toBe('first text');
    let conflict: unknown;
    try {
      await ledger.recordRunInput({ runId: 'run-f02id', inputId: 'in-1', content: 'OTHER text' });
    } catch (error) {
      conflict = error;
    }
    expect(conflict).toBeInstanceOf(RunInputConflictError);
    expect((conflict as RunInputConflictError).detail.conflict).toBe('content');
    let roleConflict: unknown;
    try {
      await ledger.recordRunInput({
        runId: 'run-f02id',
        inputId: 'in-1',
        content: 'first text',
        role: 'system'
      });
    } catch (error) {
      roleConflict = error;
    }
    expect((roleConflict as RunInputConflictError).detail.conflict).toBe('role');
  });

  it('concurrent inputs keep stable monotonic inputSeq; recovery reads that order', async () => {
    const ledger = new MemoryRunLedger();
    await ledger.recordRunInput({ runId: 'run-f02ie', inputId: 'in-b', content: 'b' });
    await ledger.recordRunInput({ runId: 'run-f02ie', inputId: 'in-a', content: 'a' });
    await ledger.recordRunInput({ runId: 'run-f02ie', inputId: 'in-c', content: 'c' });
    const inputs = await ledger.loadRunInputs('run-f02ie');
    expect(inputs.map((input) => input.inputId)).toEqual(['in-b', 'in-a', 'in-c']);
    expect(inputs.map((input) => input.inputSeq)).toEqual([1, 2, 3]);
  });
});

describe('S03 — takeover fences accept/acknowledge; no single-sided commit', () => {
  it('an old fence can neither accept nor acknowledge; the new holder can', async () => {
    const ledger = new MemoryRunLedger();
    const ownership = ownershipFor('f');
    ledger.seedRun('run-f02if');
    const first = await ledger.claimQueuedRun(ownership);
    const oldFence = first.claimed ? first.fence : '';
    ledger.seedSessionLog('sess-f02if');
    await ledger.recordRunInput({ runId: 'run-f02if', inputId: 'in-1', content: 'hello' });
    // Takeover: release, then a new claim mints a fresh fence.
    await ledger.releaseWriter({
      runId: 'run-f02if',
      runtimeSessionId: 'sess-f02if',
      writerFence: oldFence
    });
    const second = await ledger.claimQueuedRun(ownership);
    const newFence = second.claimed ? second.fence : '';
    expect(newFence).not.toBe(oldFence);
    let lateAccept: unknown;
    try {
      await ledger.acceptRunInput({
        runId: 'run-f02if',
        runtimeSessionId: 'sess-f02if',
        inputId: 'in-1',
        tenantId: 'tenant-f02i',
        writerFence: oldFence,
        expectedSessionEventCount: 0,
        event: userEvent(0, 'in-1', 'hello')
      });
    } catch (error) {
      lateAccept = error;
    }
    expect(lateAccept).toBeInstanceOf(LateWriteError);
    // Nothing half-landed: no session event, no acceptance receipt.
    expect(ledger.sessionLogFacts('sess-f02if')).toEqual({ eventCount: 0 });
    expect(ledger.inputState('run-f02if', 'in-1').accepted).toBe(false);
    let lateAck: unknown;
    try {
      await ledger.acknowledgeInputProcessed({
        runId: 'run-f02if',
        runtimeSessionId: 'sess-f02if',
        inputId: 'in-1',
        writerFence: oldFence
      });
    } catch (error) {
      lateAck = error;
    }
    expect(lateAck).toBeInstanceOf(LateWriteError);
    expect(ledger.inputState('run-f02if', 'in-1').processed).toBe(false);
    // The new holder's writes succeed.
    const accepted = await ledger.acceptRunInput({
      runId: 'run-f02if',
      runtimeSessionId: 'sess-f02if',
      inputId: 'in-1',
      tenantId: 'tenant-f02i',
      writerFence: newFence,
      expectedSessionEventCount: 0,
      event: userEvent(0, 'in-1', 'hello')
    });
    expect(accepted.replay).toBe(false);
    expect(
      await ledger.acknowledgeInputProcessed({
        runId: 'run-f02if',
        runtimeSessionId: 'sess-f02if',
        inputId: 'in-1',
        writerFence: newFence
      })
    ).toBe(false); // acceptance alone cannot prove processing
  });

  it('cross-tenant acceptance refuses with the mapping tenant surfaced', async () => {
    const ledger = new MemoryRunLedger();
    const ownership = ownershipFor('g');
    ledger.seedRun('run-f02ig');
    const claim = await ledger.claimQueuedRun(ownership);
    ledger.seedSessionLog('sess-f02ig');
    await ledger.recordRunInput({ runId: 'run-f02ig', inputId: 'in-1', content: 'hello' });
    let refusal: unknown;
    try {
      await ledger.acceptRunInput({
        runId: 'run-f02ig',
        runtimeSessionId: 'sess-f02ig',
        inputId: 'in-1',
        tenantId: 'tenant-OTHER',
        writerFence: claim.claimed ? claim.fence : '',
        expectedSessionEventCount: 0,
        event: userEvent(0, 'in-1', 'hello')
      });
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(AcceptRunInputRefusalError);
    expect((refusal as AcceptRunInputRefusalError).detail.reason).toBe('tenant-mismatch');
    expect((refusal as AcceptRunInputRefusalError).detail.mappingTenantId).toBe('tenant-f02i');
    expect(ledger.sessionLogFacts('sess-f02ig')).toEqual({ eventCount: 0 });
  });

  it('a stale expected session count refuses with the fresh count instead of appending', async () => {
    const ledger = new MemoryRunLedger();
    const ownership = ownershipFor('h');
    ledger.seedRun('run-f02ih');
    const claim = await ledger.claimQueuedRun(ownership);
    const fence = claim.claimed ? claim.fence : '';
    ledger.seedSessionLog('sess-f02ih', 3);
    await ledger.recordRunInput({ runId: 'run-f02ih', inputId: 'in-1', content: 'hello' });
    let refusal: unknown;
    try {
      await ledger.acceptRunInput({
        runId: 'run-f02ih',
        runtimeSessionId: 'sess-f02ih',
        inputId: 'in-1',
        tenantId: 'tenant-f02i',
        writerFence: fence,
        expectedSessionEventCount: 0,
        event: userEvent(0, 'in-1', 'hello')
      });
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(AcceptRunInputRefusalError);
    expect((refusal as AcceptRunInputRefusalError).detail.reason).toBe('session-seq-stale');
    expect((refusal as AcceptRunInputRefusalError).detail.actualEventCount).toBe(3);
    expect(ledger.sessionLogFacts('sess-f02ih')).toEqual({ eventCount: 3 });
  });
});

import { describe, expect, it } from 'vitest';
import { AGENT, driveAgentRun, PRINCIPAL, SCOPE, skillAuthorityFixture } from './fixtures.js';

// ---------------------------------------------------------------------------
// Round-7: cancellation travels the whole instruction chain
// ---------------------------------------------------------------------------

describe('instruction cancellation chain: run advancement → getInstruction (round-7)', () => {
  it('dispatch-time assembly hands a live cancellation signal to getInstruction; submission sealing does not', async () => {
    const fixture = skillAuthorityFixture({
      text: 'Signal chain witness instruction document.',
      responses: [{ content: 'done', toolCalls: [] }]
    });
    const { runId, run } = await driveAgentRun(fixture, 'r7-signal-chain-0001');
    expect(run.status).toBe('succeeded');
    // Submission-time pin sealing has no run to cancel (first call); the
    // model-call assembly at run advancement passes its controller's signal
    // (second call) — exactly the chain cancel() must be able to reach.
    expect(fixture.state.instructionSignals.length).toBe(2);
    expect(fixture.state.instructionSignals[0]).toBeUndefined();
    const dispatchSignal = fixture.state.instructionSignals[1];
    if (!dispatchSignal) throw new Error('dispatch-time assembly carried no signal');
    expect(dispatchSignal.aborted).toBe(false); // the run succeeded; nothing was canceled
    expect(fixture.model?.requests.length).toBe(1);
    expect(runId).toBeTruthy();
  });

  it('canceling during a parked instruction read ends the read at its owner — run converges canceled, zero model requests', async () => {
    const fixture = skillAuthorityFixture({
      text: 'Parked instruction document.',
      responses: [{ content: 'never reached', toolCalls: [] }]
    });
    // The instruction byte source now hangs until its dispatch signal aborts
    // — the exact round-7 counterexample shape (a blocked byte IO owner). The
    // park arms BEFORE submission: the very first instruction assembly (the
    // submit path's own initialization step) is the blocked read.
    fixture.state.instructionPark = true;
    const submitting = fixture.service.submit(
      { idempotencyKey: 'r7-parked-cancel-0001', prompt: 'hello' },
      { principal: PRINCIPAL, agent: AGENT }
    );
    // Wait until the parked read is holding the submission open (sealing
    // recorded no signal; the parked assembly read records one).
    for (let i = 0; i < 100 && fixture.state.instructionSignals.length < 2; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(fixture.state.instructionSignals.length).toBe(2);
    const parkedSignal = fixture.state.instructionSignals[1];
    if (!parkedSignal) throw new Error('the parked read carries no dispatch signal');
    expect(parkedSignal.aborted).toBe(false);
    const runs = await fixture.store.listRuns(SCOPE, { limit: 10 });
    const parkedRun = runs.find((candidate) => candidate.status === 'running');
    if (!parkedRun) throw new Error('the parked run is not visible in the ledger');
    const cancelResult = await fixture.service.cancel(parkedRun.id);
    expect(['canceling', 'canceled']).toContain(cancelResult.outcome);
    // The parked read is released BY THE CANCEL ITSELF — no manual unblock —
    // and the submission then completes without creating any model call.
    await submitting;
    const run = await fixture.store.getRun(parkedRun.id);
    expect(run?.status).toBe('canceled');
    expect(run?.failure).toBeNull();
    expect(parkedSignal.aborted).toBe(true);
    // No model call was ever created: zero model requests, zero executions.
    expect(fixture.state.modelCalls).toEqual([]);
    expect(fixture.target.modelRequests).toEqual([]);
    expect(fixture.model?.requests.length ?? 0).toBe(0);
  });
});

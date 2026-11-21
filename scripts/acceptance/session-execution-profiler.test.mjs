import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measureSample, measureChild, summarizeSamples } from './session-execution-profiler.mjs';

test('correlates concurrent requests by identity and accounts for the entire visible latency', () => {
  const sample = { runId: 'run', sampleTag: '2', startedAt: 100, visibleAt: 510, modelCalls: 1 };
  const events = [
    ['run.create.start', 120],
    ['run.create.end', 130],
    ['slot.acquired', 160],
    ['dispatch.begin.start', 180],
    ['receipt.start', 460],
    ['receipt.end', 470]
  ].map(([phase, at]) => ({ phase, at, runId: 'run', kind: 'model', callId: 'native-call' }));
  // Neither a different run, response order, nor the bridge's synthetic receipt is a model phase.
  events.unshift({
    phase: 'receipt.start',
    at: 101,
    runId: 'other',
    kind: 'model',
    callId: 'native-call'
  });
  events.unshift({
    phase: 'receipt.start',
    at: 102,
    runId: 'run',
    kind: 'model',
    callId: 'bridge:settlement'
  });
  measureSample(sample, events, [
    { sampleTag: '1', startedAt: 150, firstTextAt: 155 },
    { sampleTag: '2', startedAt: 200, firstTextAt: 450 }
  ]);
  assert.equal(sample.timingComplete, true);
  assert.equal(sample.phases.providerAndDecode, 260);
  assert.equal(sample.phases.localTotal, 150);
  assert.equal(sample.phases.visible, 410);
  assert.equal(sample.phases.visible, sample.phases.localTotal + sample.phases.providerAndDecode);
  measureSample(
    sample,
    events.filter((event) => event.phase !== 'slot.acquired'),
    [{ sampleTag: '2', startedAt: 200, firstTextAt: 450 }]
  );
  assert.equal(sample.timingComplete, false);
});

test('separates durable settlement, permit queue and receipt commit for the original child call', () => {
  const sample = {
    runId: 'parent',
    sessionId: 'session',
    child: { runId: 'child', callId: 'tool:actual' }
  };
  const events = [
    { phase: 'graph.terminal', at: 10, runId: 'other' },
    { phase: 'graph.terminal', at: 100, runId: 'child' },
    { phase: 'child.settlement.end', at: 120, sessionId: 'session', accepted: false },
    { phase: 'child.settlement.end', at: 150, sessionId: 'session', accepted: true },
    { phase: 'child.ready', at: 160, runId: 'parent' },
    { phase: 'child.resumed', at: 260, runId: 'parent' },
    { phase: 'receipt.end', at: 110, runId: 'parent', callId: 'tool:rejected-proposal' },
    { phase: 'receipt.start', at: 275, runId: 'parent', callId: 'tool:actual' },
    { phase: 'receipt.end', at: 280, runId: 'parent', callId: 'tool:actual' }
  ];
  assert.deepEqual(measureChild(sample, events), {
    childTerminalToSettlement: 50,
    settlementToResultReady: 10,
    resumeCapacityQueue: 100,
    resultReadyToReceipt: 20,
    toolReceiptCommit: 5,
    childTerminalToParentReceipt: 180
  });
});

test('reports per-request totals, not the sum of independent phase percentiles', () => {
  const summary = summarizeSamples([
    { phases: { model: 1000, local: 10, total: 1010 } },
    { phases: { model: 10, local: 1000, total: 1010 } }
  ]);
  assert.equal(summary.total.p95, 1010);
  assert.equal(summary.model.p95 + summary.local.p95, 2000);
  assert.equal(
    summarizeSamples(Array.from({ length: 20 }, (_, i) => ({ phases: { value: i + 1 } }))).value
      .p95,
    19
  );
});

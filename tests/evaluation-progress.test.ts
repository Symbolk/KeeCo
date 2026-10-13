import { expect, it } from 'vitest';
import type { EvaluationProgressView } from '@keeco/contracts';
import { EvaluationError, evidenceView } from '@keeco/evaluation';
import { evaluationFixture } from './evaluation-fixture.js';

it('retains completed evidence if its progress checkpoint fails', async () => {
  const f = await evaluationFixture();
  await expect(
    f.service.evaluate({
      ...f.request,
      onProgress: async (p) => {
        if (p.phase === 'verifying' && p.completed === 1) throw Error('checkpoint unavailable');
      }
    })
  ).rejects.toThrow('checkpoint unavailable');
  expect([...f.store.trials.values()][0]?.status).toBe('completed');
  expect((await f.service.evaluate(f.request)).passed).toBe(true);
  expect(f.seen).toHaveLength(1);
});

it('reports real stages and counts; replay keeps the original trial', async () => {
  const f = await evaluationFixture();
  const events: EvaluationProgressView[] = [];
  const request = {
    ...f.request,
    onProgress: async (p: EvaluationProgressView) => {
      events.push(p);
    }
  };
  const evidence = await f.service.evaluate(request);
  expect(events.map((p) => p.phase)).toEqual([
    'preparing',
    'preparing',
    'executing',
    'verifying',
    'verifying',
    'completed'
  ]);
  expect(events[2]).toMatchObject({
    taskKey: 'development-secret',
    completed: 0,
    total: 1,
    role: 'candidate'
  });
  expect(events.at(-1)).toMatchObject({ completed: 1, total: 1, passed: true });
  expect(Date.parse(events.at(-1)!.finishedAt!)).toBeGreaterThanOrEqual(
    Date.parse(events[0]!.startedAt)
  );
  events.length = 0;
  expect((await f.service.evaluate(request)).trials).toEqual(evidence.trials);
  expect(f.seen).toHaveLength(1);
  expect(events.at(-1)?.completed).toBe(1);
});

it('finishes preflight failures and cancellations without exposing exception text', async () => {
  const f = await evaluationFixture();
  const events: EvaluationProgressView[] = [];
  const onProgress = async (p: EvaluationProgressView) => {
    events.push(p);
  };
  f.contribution.preflight = async () => {
    throw Error('/private/secret credential=do-not-show');
  };
  await expect(f.service.evaluate({ ...f.request, onProgress })).rejects.toThrow();
  expect(events.at(-1)).toMatchObject({
    phase: 'failed',
    stoppedAtPhase: 'preparing',
    completed: 0,
    errorCode: 'evaluation_execution_failed'
  });
  expect(JSON.stringify(events)).not.toContain('credential');
  await expect(
    f.service.evaluate({ ...f.request, onProgress, signal: AbortSignal.abort() })
  ).rejects.toThrow();
  expect(events.at(-1)).toMatchObject({ phase: 'cancelled', errorCode: 'evaluation_cancelled' });
});

it('preserves partial counts and distinguishes failed scoring from execution failure', async () => {
  const f = await evaluationFixture();
  const plan = await f.store.plan({
    ...f.plan,
    id: f.request.lineageId,
    digest: 'new-plan',
    repeats: 2
  });
  let calls = 0;
  const execute = f.contribution.executeTrial;
  f.contribution.executeTrial = async (input) => {
    if (calls++ > 0) throw new EvaluationError('skillsbench_verifier_failed');
    return execute(input);
  };
  const events: EvaluationProgressView[] = [];
  await expect(
    f.service.evaluate({
      ...f.request,
      plan,
      onProgress: async (p) => {
        events.push(p);
      }
    })
  ).rejects.toThrow('verifier');
  expect(events.at(-1)).toMatchObject({
    phase: 'failed',
    stoppedAtPhase: 'preparing',
    completed: 1,
    total: 2,
    repeat: 1,
    errorCode: 'skillsbench_verifier_failed'
  });
  const failed = await evaluationFixture();
  await failed.service.evaluate({
    ...failed.request,
    candidate: { ...failed.request.candidate, instruction: 'wrong' },
    onProgress: async (p) => {
      events.push(p);
    }
  });
  expect(events.at(-1)).toMatchObject({ phase: 'completed', completed: 1, passed: false });
});

it('opens checked receipts, hides host paths, and rejects tampering', async () => {
  const f = await evaluationFixture();
  const evidence = await f.service.evaluate(f.request);
  const view = evidenceView(f.plan, evidence);
  expect(view.integrity).toBe('verified');
  expect(view.trials[0]?.artifacts[0]).toMatchObject({ name: 'native-result.json' });
  expect(view.trials[0]?.artifacts[0]).not.toHaveProperty('path');
  expect(() => evidenceView(f.plan, { ...evidence, score: 0 })).toThrow('evidence_mismatch');
});

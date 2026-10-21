import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { historyContentDigest } from '@keeco/agent-runtime';
import {
  createMemorySessionCore,
  InMemorySessionStore,
  InMemorySessionAdmission,
  SqliteSessionStore,
  SqliteSessionAdmission,
  SessionService,
  SessionGoalContinuation,
  type SessionAdmissionRunPort
} from '@keeco/session';
import { SessionAdvance, type RunFacts } from '@keeco/execution-plane';
import { reconcileSessionGoalCompletion } from '../packages/execution-plane/src/session-goal-completion.js';
import { goalCompletionEvidence } from '../packages/plugins/src/builtin/sessions/goal-completion-evidence.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
const idle: SessionAdmissionRunPort = {
  ownsExecution: async () => true,
  liveRootExists: async () => false,
  targetRun: async () => null,
  liveRunIds: async () => [],
  latestMainlineStatus: async () => null,
  liveRootRun: async () => null,
  mainlineRun: async () => null,
  liveRuns: async () => [],
  inputRun: async () => null,
  sessionHasLiveRuns: async () => false
};
async function fixture(sqlite = false) {
  const core = createMemorySessionCore();
  let db: SqliteDatabase | undefined;
  let path = '';
  if (sqlite) {
    const root = await mkdtemp(join(tmpdir(), 'keeco-goal-completion-'));
    path = join(root, 'state.db');
    db = await SqliteDatabase.open(path);
    cleanup.push(async () => {
      await db!.close();
      await rm(root, { recursive: true, force: true });
    });
  }
  const store = db
    ? new SqliteSessionStore(db, { bindSessionRun: async () => ({ outcome: 'bound' }) })
    : new InMemorySessionStore(core);
  if (store instanceof SqliteSessionStore) await store.initialize();
  const admission = db ? new SqliteSessionAdmission(db, idle) : new InMemorySessionAdmission(core);
  const scope = { tenantId: newEntityId(), workspaceId: newEntityId() },
    actor = { type: 'human' as const, id: newEntityId() };
  const runId = newEntityId();
  const service = new SessionService({
    store,
    admission,
    execution: {
      preflight: async () => ({ ok: true }),
      submitRun: async () => ({ outcome: 'created', runId }),
      cancelRun: async () => true
    }
  });
  const engine = new SessionGoalContinuation({ store, goals: store, sessions: service });
  const draft = await service.createDraft(scope.tenantId, actor);
  const source = await service.submit(scope, actor, {
    submissionToken: draft.submissionToken,
    kind: 'context',
    text: '实现并验证目标'
  });
  if (!source.ok) throw Error(source.message);
  const sessionId = source.sessionId;
  const goal = await engine.createGoal(scope, sessionId, {
    goalId: newEntityId(),
    actor,
    objective: '实现并验证目标',
    now: new Date(),
    nextWake: new Date(),
    stopEpoch: 0,
    quota: { maxWakes: 1 }
  });
  expect((await engine.wakeDue())[0]?.outcome).toBe('woken');
  const input = (await admission.listInputs(scope, sessionId)).at(-1)!;
  const result = { exitCode: 0, stdout: 'checks passed' };
  const evidence = [
    {
      callId: 'tool:check',
      tool: 'project.command',
      resultDigest: historyContentDigest(JSON.stringify(result))
    }
  ];
  const report = {
    objective: goal.objective,
    summary: '实现并检查通过。',
    criteria: [{ requirement: '实现并通过检查', callIds: ['check'] }]
  };
  const at = new Date().toISOString();
  const run: RunFacts = {
    runId,
    runRole: 'root',
    executionKind: 'native',
    status: 'succeeded',
    failure: null,
    output: '完成',
    answeringInputSeq: input.inputSeq,
    sourceInputSeq: 1,
    nativeCalls: [
      {
        runId, attemptId: 'attempt', kind: 'tool',
        callId: 'tool:check',
        providerOrTool: 'project.command',
        dispatchState: 'completed',
        receiptRecordedAt: at,
        receipt: { outcome: 'succeeded', result: { value: result } }
      },
      {
        runId, attemptId: 'attempt', kind: 'tool',
        callId: 'tool:finish',
        providerOrTool: 'agent.finish',
        dispatchState: 'completed',
        receiptRecordedAt: at,
        receipt: {
          outcome: 'succeeded',
          result: {
            value: { status: 'completed', summary: '完成', goalCompletion: { report, evidence } }
          }
        }
      }
    ]
  };
  const reconcile = (facts = run) =>
    reconcileSessionGoalCompletion({
      store,
      goals: store,
      admission,
      scope,
      sessionId,
      run: facts,
      now: new Date()
    });
  return {
    store,
    admission,
    service,
    engine,
    scope,
    actor,
    sessionId,
    input,
    goal,
    run,
    reconcile,
    db,
    path,
    report,
    evidence
  };
}

it.each([false, true])(
  'completes only from the goal run receipt and persists one completion (%s SQLite)',
  async (sqlite) => {
    const f = await fixture(sqlite);
    const quota = (await f.store.getGoal(f.scope, f.sessionId, f.goal.id))!.quota;
    await f.reconcile();
    await f.reconcile();
    const completed = (await f.store.getGoal(f.scope, f.sessionId, f.goal.id))!;
    expect(completed).toMatchObject({
      status: 'complete',
      nextWake: null,
      quota,
      completion: {
        kind: 'agent_reported',
        runId: f.run.runId,
        inputId: f.input.id,
        finishCallId: 'tool:finish',
        report: f.report,
        evidence: f.evidence
      }
    });
    expect(
      (await f.store.listEvents(f.scope, f.sessionId, { limit: 100 })).events.filter(
        (event) => event.type === 'goal.updated'
      )
    ).toHaveLength(1);
    expect(await f.engine.wakeDue()).toEqual([]);
    if (f.db) {
      await f.db.close();
      const reopened = await SqliteDatabase.open(f.path);
      try {
        const store = new SqliteSessionStore(reopened, { bindSessionRun: async () => ({ outcome: 'bound' }) });
        await store.initialize();
        expect(await store.getGoal(f.scope, f.sessionId, f.goal.id)).toEqual(completed);
      } finally {
        await reopened.close();
      }
    }
  }
);

it.each([
  'no_report',
  'wrong_objective',
  'wrong_digest',
  'missing_call',
  'failed_command',
  'failed_run',
  'child',
  'wrong_run',
  'human_input',
  'new_input',
  'paused',
  'stop_epoch'
])('does not turn %s into goal completion', async (condition) => {
  const f = await fixture();
  const run = structuredClone(f.run);
  const value = (
    run.nativeCalls![1]!.receipt!.result as {
      value: { goalCompletion?: { report: typeof f.report; evidence: typeof f.evidence } };
    }
  ).value;
  if (condition === 'no_report') delete value.goalCompletion;
  if (condition === 'wrong_objective') value.goalCompletion!.report.objective = '仅完成其中一步';
  if (condition === 'wrong_digest')
    value.goalCompletion!.evidence[0]!.resultDigest = 'sha256:forged';
  if (condition === 'missing_call')
    value.goalCompletion!.report.criteria[0]!.callIds = ['not-a-call'];
  if (condition === 'failed_command')
    (run.nativeCalls![0]!.receipt!.result as { value: { exitCode: number } }).value.exitCode = 1;
  if (condition === 'failed_run') Object.assign(run, { status: 'failed' });
  if (condition === 'child') Object.assign(run, { runRole: 'child' });
  if (condition === 'wrong_run') Object.assign(run, { runId: newEntityId() });
  if (condition === 'human_input')
    Object.assign(f.input, { actorType: 'human', actorId: f.actor.id });
  if (condition === 'human_input') vi.spyOn(f.admission, 'listInputs').mockResolvedValue([f.input]);
  if (condition === 'new_input') {
    const draft = await f.service.createDraft(f.scope.tenantId, f.actor);
    await f.service.submit(f.scope, f.actor, {
      sessionId: f.sessionId,
      submissionToken: draft.submissionToken,
      kind: 'context',
      text: '补充要求'
    });
  }
  if (condition === 'paused')
    await f.store.updateGoal(f.scope, f.sessionId, f.goal.id, {
      expectedRevision: 1,
      status: 'paused',
      now: new Date()
    });
  if (condition === 'stop_epoch') {
    const session = (await f.store.getSession(f.scope, f.sessionId))!;
    vi.spyOn(f.store, 'getSession').mockResolvedValue({
      ...session,
      stopEpoch: session.stopEpoch + 1
    });
  }
  await f.reconcile(run);
  expect((await f.store.getGoal(f.scope, f.sessionId, f.goal.id))!.status).not.toBe('complete');
});

it('retries atomic completion before settling the input after a database failure', async () => {
  const f = await fixture(true);
  const advance = new SessionAdvance({
    service: f.service,
    store: f.store,
    admission: f.admission,
    goals: f.store,
    runs: { getRun: async () => f.run }
  });
  await f.db!.query(
    "CREATE TRIGGER reject_completion BEFORE INSERT ON session_events WHEN NEW.type='goal.updated' BEGIN SELECT RAISE(ABORT, 'fixture interruption'); END"
  );
  await expect(advance.advanceSession(f.scope, f.sessionId)).rejects.toThrow(
    'fixture interruption'
  );
  expect((await f.admission.getInput(f.scope, f.sessionId, f.input.id))!.status).toBe(
    'runtime_received'
  );
  expect((await f.store.getGoal(f.scope, f.sessionId, f.goal.id))!.status).toBe('budget_exhausted');
  await f.db!.query('DROP TRIGGER reject_completion');
  await advance.advanceSession(f.scope, f.sessionId);
  expect((await f.admission.getInput(f.scope, f.sessionId, f.input.id))!.status).toBe('processed');
  expect((await f.store.getGoal(f.scope, f.sessionId, f.goal.id))!.status).toBe('complete');
});

it('checks the session fence inside the SQLite completion transaction', async () => {
  const f = await fixture(true);
  const transaction = f.db!.transaction.bind(f.db);
  vi.spyOn(f.db!, 'transaction').mockImplementationOnce(async (statements) => {
    await f.db!.query('UPDATE sessions SET next_input_seq=next_input_seq+1 WHERE id=?', [
      f.sessionId
    ]);
    return transaction(statements);
  });
  await expect(f.reconcile()).rejects.toThrow();
  expect((await f.store.getGoal(f.scope, f.sessionId, f.goal.id))!.status).toBe('budget_exhausted');
  expect(
    (await f.store.listEvents(f.scope, f.sessionId, { limit: 100 })).events.some(
      (event) => event.type === 'goal.updated'
    )
  ).toBe(false);
});

it.each(['agent.plan', 'agent.result', 'agent.capabilities', 'session.evidence.read'])(
  'does not use %s as independent completion evidence',
  async (tool) => {
    const f = await fixture();
    await expect(
      goalCompletionEvidence(f.report, async () => ({
        callId: 'check',
        tool,
        arguments: null,
        result: { content: '{}', encoding: 'stored-json' }
      }))
    ).rejects.toThrow('goal_completion_evidence_required');
  }
);

import { expect, it } from 'vitest';
import { createProductMeasurements } from '@keeco/shared/telemetry/product';
import { initialSessionViewState, type SessionViewState } from './sessionReducer';
import { completedReplyRun, observeProductTasks } from './productTaskObservations';

it('links a displayed model reply only to its own successful canonical run in the same session', () => {
  const reply: SessionViewState['items'][string] = {
    itemId: 'model-message:final',
    kind: 'agent_message',
    sessionId: 'session',
    parentItemId: null,
    revision: 1,
    throughCursor: 'cursor',
    audience: 'members',
    payload: { runId: 'run', status: 'succeeded', text: 'Result' }
  };
  const state: SessionViewState = { ...initialSessionViewState, status: 'ready', items: { reply } };
  expect(completedReplyRun(state, reply)).toBeUndefined();
  state.items.settled = {
    ...reply,
    itemId: 'run:other',
    payload: { runId: 'other', status: 'succeeded' }
  };
  expect(completedReplyRun(state, reply)).toBeUndefined();
  state.items.settled = {
    ...reply,
    itemId: 'run:run',
    payload: { runId: 'run', status: 'running' }
  };
  expect(completedReplyRun(state, reply)).toBeUndefined();
  state.items.settled.payload = { runId: 'run', status: 'succeeded' };
  expect(completedReplyRun(state, reply)).toBe('run');
  state.items.settled.sessionId = 'other-session';
  expect(completedReplyRun(state, reply)).toBeUndefined();
  state.items.settled.sessionId = 'session';
  state.connection = 'revoked';
  expect(completedReplyRun(state, reply)).toBeUndefined();
});

it('joins verified question continuation runs and waits through answered-but-not-yet-bound inputs', () => {
  const values = new Map<string, string>();
  const store = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    }
  };
  const samples: { name: string; value: number }[] = [];
  const measurements = createProductMeasurements({
    local: () => store,
    tab: () => store,
    now: () => 1000,
    emit: (name, value) => {
      samples.push({ name, value });
    }
  });
  const item = (
    itemId: string,
    kind: 'question' | 'agent_message',
    payload: object
  ): SessionViewState['items'][string] => ({
    itemId,
    kind,
    sessionId: 'session',
    parentItemId: null,
    revision: 1,
    throughCursor: 'cursor',
    audience: 'members',
    payload
  });
  const state: SessionViewState = {
    ...initialSessionViewState,
    status: 'ready',
    liveRun: { runId: 'parent', status: 'running' },
    items: {
      question: item('question:q', 'question', {
        questionId: 'q',
        askedByRun: 'parent',
        blocking: 'run',
        responseMode: 'continue'
      }),
      parent: item('run:parent', 'agent_message', { runId: 'parent', status: 'succeeded' })
    }
  };
  measurements.begin('question', 'q', 'parent');
  observeProductTasks(state, measurements);
  expect(samples.filter((row) => row.name.startsWith('task_'))).toEqual([]);
  state.inputs = [
    {
      id: 'answer',
      inputSeq: 2,
      kind: 'advance',
      status: 'accepted',
      targetRunId: null,
      claim: null,
      blockedReason: null,
      createdAt: '',
      questionContinuation: { questionId: 'q', runId: 'parent', responseMode: 'continue' }
    }
  ];
  state.items.question!.payload = {
    questionId: 'q',
    askedByRun: 'parent',
    blocking: 'run',
    answered: true
  };
  observeProductTasks(state, measurements);
  expect(samples.filter((row) => row.name.startsWith('task_'))).toEqual([]);
  state.inputs[0]!.claim = { claimedByRun: 'child' };
  state.inputs[0]!.status = 'runtime_received';
  state.liveRun = { runId: 'child', status: 'running' };
  const answerProjection = {
    ...item('input:answer', 'agent_message', {
      origin: 'question-answer',
      questionId: 'q',
      continuationRunId: 'parent',
      runId: 'child'
    }),
    kind: 'user_message'
  };
  // Child components can observe an approval before their parent effect joins the lineage.
  measurements.begin('approval', 'child-call', 'child');
  observeProductTasks(state, measurements);
  state.items.answer = answerProjection as SessionViewState['items'][string];
  state.inputs = []; // The durable projection retains the verified relationship.
  state.items.child = item('run:child', 'agent_message', { runId: 'child', status: 'succeeded' });
  observeProductTasks(state, measurements);
  observeProductTasks(state, measurements);
  expect(samples.filter((row) => row.name.startsWith('task_'))).toEqual([
    { name: 'task_succeeded', value: 1 },
    { name: 'task_interventions', value: 2 }
  ]);
});

it('uses canonical task settlements, excludes call failures, old history and revoked views', () => {
  const values = new Map<string, string>();
  const store = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    }
  };
  const samples: string[] = [];
  const measurements = createProductMeasurements({
    local: () => store,
    tab: () => store,
    now: () => 1000,
    emit: (name) => {
      samples.push(name);
    }
  });
  const state: SessionViewState = {
    ...initialSessionViewState,
    status: 'ready',
    liveRun: { runId: 'live', status: 'running' }
  };
  const item = (
    itemId: string,
    runId: string,
    status: string
  ): SessionViewState['items'][string] => ({
    itemId,
    sessionId: 'session',
    kind: 'agent_message',
    parentItemId: null,
    revision: 1,
    throughCursor: 'cursor',
    audience: 'members',
    payload: { runId, status, lastEventType: 'run.settled' }
  });
  state.items = {
    input: { ...item('input:source', 'live', 'runtime_received'), kind: 'user_message' },
    call: item('model:call', 'live', 'failed'),
    history: item('run:old', 'old', 'succeeded')
  };
  observeProductTasks(state, measurements);
  expect(samples).toEqual([]);
  state.items.live = item('run:live', 'live', 'succeeded');
  observeProductTasks({ ...state, connection: 'revoked' }, measurements);
  expect(samples).toEqual([]);
  observeProductTasks(state, measurements);
  observeProductTasks(state, measurements);
  expect(samples).toEqual(['task_succeeded', 'task_interventions']);
});

it('does not treat background goal wakes or meeting organization runs as completed ordinary tasks', () => {
  const values = new Map<string, string>();
  const store = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    }
  };
  const samples: string[] = [];
  const measurements = createProductMeasurements({
    local: () => store,
    tab: () => store,
    now: () => 1000,
    emit: (name) => {
      samples.push(name);
    }
  });
  for (const origin of ['goal-continuation', 'meeting-organizer']) {
    const state: SessionViewState = {
      ...initialSessionViewState,
      status: 'ready',
      liveRun: { runId: origin, status: 'running' },
      inputs: [
        {
          id: 'input',
          inputSeq: 1,
          kind: 'advance',
          status: 'runtime_received',
          targetRunId: null,
          claim: { claimedByRun: origin },
          blockedReason: null,
          createdAt: ''
        }
      ],
      items: {
        input: {
          itemId: 'input:input',
          sessionId: 'session',
          kind: 'notice',
          parentItemId: null,
          revision: 1,
          throughCursor: 'cursor',
          audience: 'members',
          payload: { origin }
        }
      }
    };
    observeProductTasks(state, measurements);
    state.inputs = [];
    state.items = {
      result: {
        itemId: `run:${origin}`,
        sessionId: 'session',
        kind: 'notice',
        parentItemId: null,
        revision: 1,
        throughCursor: 'cursor',
        audience: 'members',
        payload: { runId: origin, status: 'succeeded' }
      }
    };
    observeProductTasks(state, measurements);
    measurements.continueTask(origin, `${origin}-child`);
    measurements.task(`${origin}-child`, 'succeeded');
  }
  expect(samples).toEqual([]);
});

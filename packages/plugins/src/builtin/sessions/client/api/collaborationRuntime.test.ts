import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  admittedRunFromAck,
  appendCollaborationInput,
  compactCollaborationContext,
  CollaborationRuntimeChannel,
  startCollaborationRun,
  sendCollaborationMessage,
  subscribeCollaboration
} from '@keeco/plugins/builtin/sessions/client/api/collaborationRuntime';
import type {
  CollaborationRunActivityView,
  CollaborationRunPresentationView,
  CollaborationRunView
} from '@keeco/shared/api/types';

const activePresentation: CollaborationRunPresentationView = {
  lifecycle: 'active',
  stage: 1,
  label: '执行中',
  detail: '智能体正在处理请求',
  activity: '智能体正在处理请求…',
  tone: 'running',
  allowedActions: ['cancel']
};

function activityConversation(
  collaborationId: string,
  runId: string,
  activity?: CollaborationRunActivityView
): CollaborationRunView {
  return {
    collaborationId,
    runId,
    status: 'running',
    presentation: activePresentation,
    strategy: 'supervisor',
    goal: { id: 'goal-activity', title: '执行真实调用', outcome: '', successCriteria: [] },
    steps: [
      {
        id: 'step-activity',
        role: 'delegate',
        status: 'running',
        agentName: '执行智能体',
        attempt: 1,
        dependsOn: [],
        ...(activity
          ? {
              agentLoop: {
                status: 'running' as const,
                turns: [{ number: 1, steps: [activity] }]
              }
            }
          : {})
      }
    ],
    usage: {
      tokens: 0,
      costMicros: 0,
      maxTokens: 0,
      maxCostMicros: 0,
      handoffs: 0,
      replans: 0
    },
    createdAt: '2026-08-20T12:00:00Z',
    updatedAt: '2026-08-20T12:00:00Z'
  };
}

function activityPayload(revision: number, status: CollaborationRunActivityView['status']) {
  const activityId = 'activity-public-1';
  const parentActivityId = 'activity-parent-1';
  return {
    activityId,
    parentActivityId,
    revision,
    stepId: 'step-activity',
    turn: 1,
    sequence: 1,
    activity: {
      activityId,
      parentActivityId,
      revision,
      sequence: 1,
      kind: 'tool',
      status,
      subject: 'web.search',
      operation: 'search',
      title: '检索公开资料',
      surfaces: ['card', 'link']
    }
  };
}

it('accepts native host search receipts in durable snapshots without a fabricated plugin lifecycle', () => {
  const run = activityConversation('native-search-collaboration', 'native-search-run');
  run.activities = [
    {
      scope: 'run',
      activityId: 'native-search-1',
      parentActivityId: 'host-1',
      revision: 1,
      kind: 'tool',
      status: 'succeeded',
      subject: '模型原生搜索',
      operation: 'web_search',
      output: { id: 'ws_1', evidence: 'call', queries: ['news'] }
    }
  ];
  expect(admittedRunFromAck({ run }, run.collaborationId, run.runId)?.activities).toEqual(
    run.activities
  );
});

it('restores document evidence outside a compacted trace and rejects malformed receipts', () => {
  const run = activityConversation('document-collaboration', 'document-run');
  run.activityWindow = { epoch: 4, retained: 0, hasEarlier: true };
  run.documentReceipts = [
    {
      activityId: 'created-document',
      revision: 1,
      documentId: 'office-release',
      version: 3,
      digest: `sha256:${'a'.repeat(64)}`,
      format: 'docx',
      name: '发布计划.docx',
      attachmentId: 'export-v3',
      sizeBytes: 3537
    }
  ];
  const restored = admittedRunFromAck({ run }, run.collaborationId, run.runId);
  expect(restored?.documentReceipts).toEqual(run.documentReceipts);
  expect(restored?.activities).toBeUndefined();
  for (const invalid of [
    { version: 0 },
    { digest: 'unverified' },
    { documentId: '../other' },
    { format: 'exe' },
    { attachmentId: '../file' },
    { sizeBytes: -1 }
  ]) {
    expect(
      admittedRunFromAck(
        { run: { ...run, documentReceipts: [{ ...run.documentReceipts[0], ...invalid }] } },
        run.collaborationId,
        run.runId
      )
    ).toBeUndefined();
  }
});

it('restores typed wait receipts without accepting incomplete or unrelated evidence', () => {
  const run = activityConversation('wait-collaboration', 'wait-run');
  const wait = {
    id: 'host-event-1',
    matterId: 'matter-1',
    objectType: 'document_version',
    objectRef: 'office-release',
    expectedCondition: 'v3',
    state: 'satisfied',
    label: '等待条件已满足',
    detail: '已核验v3。',
    startedAt: run.createdAt,
    completedAt: run.updatedAt,
    receipt: `sha256:${'a'.repeat(64)}`
  };
  const parsed = admittedRunFromAck(
    { run: { ...run, eventWaits: [{ ...wait, privatePayload: 'not-public' }] } },
    run.collaborationId,
    run.runId
  );
  expect(parsed?.eventWaits).toEqual([wait]);
  for (const invalid of [
    { id: '' },
    { state: 'running' },
    { receipt: 'passed' },
    { completedAt: undefined },
    { completedAt: '2020-01-01T00:00:00Z' },
    { deadline: run.createdAt },
    { objectType: 'model_claim' }
  ]) {
    expect(
      admittedRunFromAck(
        { run: { ...run, eventWaits: [{ ...wait, ...invalid }] } },
        run.collaborationId,
        run.runId
      )
    ).toBeUndefined();
  }
});

it.each(['satisfied', 'unmet'] as const)(
  'does not resurrect a %s wait from sparse or out-of-order snapshots',
  (state) => {
    const channel = new CollaborationRuntimeChannel();
    const base = activityConversation('wait-history', 'wait-run');
    const wait: NonNullable<CollaborationRunView['eventWaits']>[number] = {
      id: 'host-event-1',
      matterId: 'matter-1',
      objectType: 'test_result',
      objectRef: 'evaluation:release-tests-42',
      expectedCondition: 'passed',
      state,
      label: '等待条件已满足',
      detail: '已收到通过回执。',
      startedAt: base.createdAt,
      completedAt: base.updatedAt,
      receipt: `sha256:${'a'.repeat(64)}`
    };
    channel.primeRun({ ...base, eventWaits: [wait], updatedAt: '2026-08-20T12:00:02Z' });
    expect(channel.primeRun({ ...base, eventWaits: [] }).eventWaits).toEqual([wait]);
    expect(channel.primeRun({ ...base, updatedAt: '2026-08-20T12:00:03Z' }).eventWaits).toEqual([
      wait
    ]);
    expect(
      channel.primeRun({
        ...base,
        eventWaits: [{ ...wait, state: 'pending', completedAt: undefined, receipt: undefined }],
        updatedAt: '2026-08-20T12:00:04Z'
      }).eventWaits
    ).toEqual([wait]);
    expect(channel.primeRun({ ...base, runId: 'other-run' }).eventWaits).toBeUndefined();
  }
);

it('restores an unmet evaluation condition only with a terminal receipt', () => {
  const run = activityConversation('evaluation-wait', 'evaluation-run');
  const wait = {
    id: 'evaluation-wait-1',
    matterId: 'matter-1',
    objectType: 'test_result',
    objectRef: 'evaluation:test-run',
    expectedCondition: 'passed',
    state: 'unmet',
    label: '测试结果未满足条件',
    detail: '本次评测已结束，结果为“未通过”；等待要求为“通过”。',
    startedAt: run.createdAt,
    completedAt: run.updatedAt,
    receipt: `sha256:${'a'.repeat(64)}`
  };
  expect(
    admittedRunFromAck({ run: { ...run, eventWaits: [wait] } }, run.collaborationId, run.runId)
      ?.eventWaits
  ).toEqual([wait]);
  for (const invalid of [
    { receipt: undefined },
    { receipt: 'failed' },
    { completedAt: undefined }
  ]) {
    expect(
      admittedRunFromAck(
        { run: { ...run, eventWaits: [{ ...wait, ...invalid }] } },
        run.collaborationId,
        run.runId
      )
    ).toBeUndefined();
  }
});

it('accepts a persisted wait cancellation after a control acknowledgement even with a fast browser clock', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
  try {
    const channel = new CollaborationRuntimeChannel();
    const base = activityConversation('wait-control', 'wait-run');
    const pending: NonNullable<CollaborationRunView['eventWaits']>[number] = {
      id: 'host-event-1',
      matterId: 'matter-1',
      objectType: 'document_version',
      objectRef: 'office-release',
      expectedCondition: 'v7',
      state: 'pending',
      label: '等待文档更新',
      detail: '等待v7后继续',
      startedAt: base.createdAt
    };
    channel.primeRun({
      ...base,
      eventWaits: [pending],
      presentation: { ...activePresentation, lifecycle: 'waiting' }
    });
    const terminal: CollaborationRunPresentationView = {
      ...activePresentation,
      lifecycle: 'terminal',
      label: '已停止',
      allowedActions: []
    };
    const acknowledged = channel.applyAcknowledgedState(
      base.collaborationId,
      base.runId,
      'cancelled',
      terminal
    );
    const stopped = {
      ...pending,
      state: 'cancelled' as const,
      label: '等待已停止',
      detail: '本次等待已取消',
      completedAt: '2026-08-20T12:00:02Z'
    };
    const settled = channel.primeRun({
      ...base,
      status: 'cancelled',
      presentation: terminal,
      updatedAt: stopped.completedAt,
      eventWaits: [stopped]
    });
    expect(settled.eventWaits).toEqual([stopped]);
    expect(acknowledged?.updatedAt).toBe(base.updatedAt);
    expect(settled.updatedAt).toBe(stopped.completedAt);
    expect(channel.primeRun({ ...base, eventWaits: [pending] }).eventWaits).toEqual([stopped]);
  } finally {
    vi.useRealTimers();
  }
});

it('orders acknowledged controls by server time and allows a later explicit resume', () => {
  const channel = new CollaborationRuntimeChannel();
  const base = activityConversation('control-order', 'control-run');
  channel.primeRun(base);
  const stopped: CollaborationRunPresentationView = {
    ...activePresentation,
    lifecycle: 'terminal',
    allowedActions: []
  };
  const at = '2026-08-20T12:00:02.000001Z';
  expect(
    channel.applyAcknowledgedState(base.collaborationId, base.runId, 'cancelled', stopped, at)
      ?.updatedAt
  ).toBe(at);
  expect(
    channel.applyAcknowledgedState(
      base.collaborationId,
      base.runId,
      'cancelling',
      activePresentation,
      '2026-08-20T12:00:02Z'
    )?.status
  ).toBe('cancelled');
  expect(
    channel.applyAcknowledgedState(
      base.collaborationId,
      base.runId,
      'running',
      activePresentation,
      at
    )?.status
  ).toBe('cancelled');
  expect(
    channel.applyAcknowledgedState(
      base.collaborationId,
      base.runId,
      'queued',
      activePresentation,
      '2026-08-20T12:00:03Z'
    )?.status
  ).toBe('queued');
});

it('does not lose document evidence to stale or sparse snapshots and isolates runs', () => {
  const channel = new CollaborationRuntimeChannel();
  const base = activityConversation('durable-documents', 'created-document-run');
  const documentReceipts: NonNullable<CollaborationRunView['documentReceipts']> = [
    {
      activityId: 'created-document',
      revision: 1,
      documentId: 'office-release',
      version: 3,
      digest: `sha256:${'a'.repeat(64)}`,
      format: 'docx',
      name: '发布计划.docx'
    }
  ];
  channel.primeRun({ ...base, documentReceipts, updatedAt: '2026-08-20T12:00:02Z' });
  expect(channel.primeRun({ ...base, documentReceipts: [] }).documentReceipts).toEqual(
    documentReceipts
  );
  expect(channel.primeRun({ ...base, updatedAt: '2026-08-20T12:00:03Z' }).documentReceipts).toEqual(
    documentReceipts
  );
  expect(channel.primeRun({ ...base, runId: 'different-run' }).documentReceipts).toBeUndefined();
  expect(
    channel.primeRun({ ...base, documentReceipts: [], updatedAt: '2026-08-20T12:00:04Z' })
      .documentReceipts
  ).toEqual([]);
});

it('retains admitted plugins across older realtime snapshots without conflating explicit empty selections', () => {
  const channel = new CollaborationRuntimeChannel();
  const base = activityConversation('plugin-collaboration', 'plugin-run');
  const plugins = { collaborationPluginIds: ['keeco.office.office'], agentOverrides: [] };
  channel.primeRun({ ...base, plugins, attachments: [] });
  expect(channel.primeRun({ ...base, status: 'succeeded' }).plugins).toEqual(plugins);
  expect(
    channel.primeRun({ ...base, plugins: { collaborationPluginIds: [], agentOverrides: [] } })
      .plugins
  ).toEqual({ collaborationPluginIds: [], agentOverrides: [] });
  expect(channel.primeRun({ ...base, runId: 'another-run' }).plugins).toBeUndefined();
});

it('keeps restored model preferences through older snapshots and separates runs', () => {
  const channel = new CollaborationRuntimeChannel();
  const base = activityConversation('model-collaboration', 'model-run');
  const preferences = {
    modelPreference: 'model-minimax',
    thinkingEffort: 'high',
    speedPreference: 'stable'
  } as const;
  channel.primeRun({ ...base, ...preferences });
  expect(channel.primeRun({ ...base, status: 'succeeded' })).toMatchObject(preferences);
  expect(channel.primeRun({ ...base, modelPreference: 'auto' }).modelPreference).toBe('auto');
  expect(channel.primeRun({ ...base, runId: 'another-run' }).modelPreference).toBeUndefined();
});

it('accepts bounded Harness work counters in snapshots and rejects malformed progress', () => {
  const run = activityConversation('progress-collaboration', 'progress-run');
  run.activities = [
    {
      scope: 'run',
      activityId: 'process-1',
      parentActivityId: 'parent-1',
      revision: 1,
      kind: 'plugin',
      status: 'running',
      startedAt: run.createdAt,
      process: {
        attribution: { name: 'Office', vendor: 'KeeCo', version: '1' },
        method: 'invoke',
        status: 'invoking',
        copyKey: {
          contractId: 'harness.tool.v1',
          contractVersion: 'v1',
          method: 'invoke',
          status: 'invoking'
        },
        progress: { completed: 2, total: 5 }
      }
    }
  ];
  const accepted = admittedRunFromAck({ run }, run.collaborationId, run.runId);
  expect(accepted?.activities?.[0]?.process?.progress).toEqual({ completed: 2, total: 5 });
  for (const counters of [
    { completed: 6, total: 5 },
    { completed: -1, total: 5 },
    { completed: 0.5, total: 5 },
    { completed: 2, total: Number.MAX_SAFE_INTEGER + 1 }
  ]) {
    const invalid = structuredClone(run);
    invalid.activities![0]!.process!.progress = counters;
    expect(admittedRunFromAck({ run: invalid }, run.collaborationId, run.runId)).toBeUndefined();
  }
});

it('validates and preserves applied run user inputs across older realtime snapshots', () => {
  const channel = new CollaborationRuntimeChannel();
  const base = activityConversation('input-collaboration', 'input-run');
  const userInputs = [
    {
      id: 'input-1',
      content: '请先核对发布时间。',
      source: 'composer' as const,
      attachments: [
        {
          id: 'file-1',
          name: 'brief.txt',
          mediaType: 'text/plain',
          sizeBytes: 20,
          contentDigest: `sha256:${'a'.repeat(64)}`,
          extractedCharacters: 20,
          truncated: false,
          status: 'ready' as const,
          createdAt: '2026-08-31T00:00:00Z'
        }
      ],
      createdAt: '2026-08-31T00:00:00Z'
    }
  ];
  expect(
    admittedRunFromAck({ run: { ...base, userInputs } }, base.collaborationId, base.runId)
      ?.userInputs
  ).toEqual(userInputs);
  expect(
    admittedRunFromAck(
      { run: { ...base, userInputs: [{ ...userInputs[0], source: 'unknown' }] } },
      base.collaborationId,
      base.runId
    )
  ).toBeUndefined();

  channel.primeRun({ ...base, userInputs });
  expect(channel.primeRun({ ...base, status: 'succeeded' }).userInputs).toEqual(userInputs);
  expect(channel.primeRun({ ...base, userInputs: [] }).userInputs).toEqual([]);
});

function epochActivityPayload(
  activityId: string,
  sequence: number,
  epoch: number,
  revision: number,
  status: CollaborationRunActivityView['status']
) {
  const payload = activityPayload(revision, status);
  return {
    ...payload,
    activityId,
    epoch,
    sequence,
    activity: {
      ...payload.activity,
      activityId,
      sequence
    }
  };
}

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.CONNECTING;
  readonly protocol: string;
  readonly sent: string[] = [];
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onerror?: () => void;
  onclose?: () => void;

  constructor(_url: string | URL, protocols?: string | string[]) {
    this.protocol = Array.isArray(protocols) ? (protocols[0] ?? '') : (protocols ?? '');
    FakeWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }

  receive(value: unknown) {
    this.onmessage?.({ data: JSON.stringify(value) });
  }

  disconnect() {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.();
  }

  close() {
    this.disconnect();
  }
}

function sentCommands(socket: FakeWebSocket) {
  return socket.sent.map((raw) => JSON.parse(raw) as { id: string; type: string });
}

function acknowledge(socket: FakeWebSocket, command: { id: string; type: string }) {
  socket.receive({
    version: 1,
    kind: 'ack',
    type: 'command.accepted',
    id: `ack:${command.id}`,
    scope: command.type === 'connection.resume' ? 'connection' : 'collaboration',
    correlationId: command.id,
    payload: { accepted: true }
  });
}

interface AgentExecutionGoldenActivity {
  key: string;
  kind: CollaborationRunActivityView['kind'];
  status: CollaborationRunActivityView['status'];
  subject: string;
  operation: string;
  revision: number;
  output?: string;
}

interface AgentExecutionGoldenStep {
  step: string;
  role: 'delegate' | 'review' | 'synthesize';
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped' | 'cancelled';
  dependsOn: string[] | null;
  output?: string;
  activities?: AgentExecutionGoldenActivity[];
}

interface AgentExecutionGoldenEvent {
  sequence: number;
  type: 'activity.upsert' | 'output.delta' | 'run.snapshot' | 'run.completed';
  status?: CollaborationRunView['status'];
  planRevision?: number;
  steps?: AgentExecutionGoldenStep[];
  activity?: AgentExecutionGoldenActivity;
  delta?: { step: string; channel: 'answer' | 'reasoning'; index: number; text: string };
  result?: string;
  usage?: CollaborationRunView['usage'];
}

interface AgentExecutionGoldenFixture {
  folds: Array<{ name: string; events: AgentExecutionGoldenEvent[] }>;
  final: { status: CollaborationRunView['status']; result: string };
}

const goldenCollaborationId = 'collaboration-agent-execution-golden';
const goldenRunId = 'run-agent-execution-golden';

function loadAgentExecutionGoldenFixture(): AgentExecutionGoldenFixture {
  const fixturePath = resolve(
    // Frozen execution trace captured from the retired Go backend; see
    // src/client/testdata for provenance.
    import.meta.dirname,
    '../../../../../../../src/client/testdata/agent_execution_golden_trace.json'
  );
  return JSON.parse(readFileSync(fixturePath, 'utf8')) as AgentExecutionGoldenFixture;
}

function goldenStepId(step: string): string {
  return `step-${step}`;
}

function goldenActivityIdentity(key: string) {
  return {
    activityId: `activity-${key.replaceAll(':', '-')}`,
    parentActivityId: `activity-parent-${key.split(':')[0]}`
  };
}

function goldenActivityView(activity: AgentExecutionGoldenActivity): CollaborationRunActivityView {
  const [, , rawSequence] = activity.key.split(':');
  return {
    ...goldenActivityIdentity(activity.key),
    revision: activity.revision,
    sequence: Number(rawSequence),
    kind: activity.kind,
    status: activity.status,
    subject: activity.subject,
    operation: activity.operation,
    ...(activity.output ? { output: { summaryRecorded: true } } : {})
  };
}

function goldenPresentation(status: CollaborationRunView['status']) {
  if (status === 'succeeded') {
    return {
      lifecycle: 'terminal',
      stage: 3,
      label: '执行完成',
      detail: '本轮请求已完成',
      activity: '执行完成',
      tone: 'success',
      allowedActions: []
    };
  }
  return activePresentation;
}

function goldenSnapshotPayload(event: AgentExecutionGoldenEvent) {
  const status = event.status ?? 'running';
  return {
    collaborationId: goldenCollaborationId,
    runId: goldenRunId,
    status,
    presentation: goldenPresentation(status),
    strategy: 'parallel',
    planRevision: event.planRevision,
    goal: {
      id: 'goal-agent-execution-golden',
      title: '形成采购会议纪要与付款建议',
      outcome: '形成采购会议纪要与付款建议',
      successCriteria: ['结果完整且可直接使用']
    },
    steps: (event.steps ?? []).map((step) => ({
      id: goldenStepId(step.step),
      role: step.role,
      status: step.status,
      agentName: step.step,
      attempt: step.status === 'pending' ? 0 : 1,
      dependsOn: (step.dependsOn ?? []).map(goldenStepId),
      ...(step.output ? { output: { answer: step.output } } : {}),
      ...(step.activities?.length
        ? {
            agentLoop: {
              status: step.status,
              turns: [
                {
                  number: 1,
                  steps: step.activities.map(goldenActivityView)
                }
              ]
            }
          }
        : {})
    })),
    ...(event.result ? { result: { answer: event.result } } : {}),
    usage: {
      tokens: event.usage?.tokens ?? 0,
      costMicros: event.usage?.costMicros ?? 0,
      maxTokens: 0,
      maxCostMicros: 0,
      handoffs: event.usage?.handoffs ?? 0,
      replans: event.usage?.replans ?? 0
    },
    createdAt: '2026-08-21T12:00:00Z',
    updatedAt: '2026-08-21T12:00:04Z'
  };
}

function goldenEnvelope(event: AgentExecutionGoldenEvent) {
  let payload: unknown;
  switch (event.type) {
    case 'run.snapshot':
      payload = goldenSnapshotPayload(event);
      break;
    case 'activity.upsert': {
      const activity = event.activity!;
      const [step, rawTurn, rawSequence] = activity.key.split(':');
      const identity = goldenActivityIdentity(activity.key);
      payload = {
        ...identity,
        revision: activity.revision,
        stepId: goldenStepId(step),
        turn: Number(rawTurn),
        sequence: Number(rawSequence),
        activity: goldenActivityView(activity)
      };
      break;
    }
    case 'output.delta':
      payload = {
        stepId: goldenStepId(event.delta!.step),
        index: event.delta!.index,
        turn: 1,
        channel: event.delta!.channel,
        delta: event.delta!.text
      };
      break;
    case 'run.completed':
      payload = { state: event.status };
      break;
  }
  return {
    version: 1,
    kind: 'event',
    type: event.type,
    id: `event-agent-execution-golden-${event.sequence}`,
    scope: 'collaboration',
    collaborationId: goldenCollaborationId,
    runId: goldenRunId,
    sequence: event.sequence,
    occurredAt: `2026-08-21T12:00:${String(event.sequence).padStart(2, '0')}Z`,
    payload
  };
}

describe('Collaboration Runtime Channel', () => {
  it('waits for durable run state beyond the former client snapshot timeout', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const runtime = new CollaborationRuntimeChannel();
    const controller = new AbortController();
    const waiting = runtime.waitForRun(
      'long-collaboration',
      'long-run',
      controller.signal,
      (run) => run.status === 'succeeded'
    );
    let outcome = 'pending';
    void waiting.then(
      () => {
        outcome = 'resolved';
      },
      () => {
        outcome = 'rejected';
      }
    );
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    await vi.advanceTimersByTimeAsync(0);
    acknowledge(
      socket,
      sentCommands(socket).find((command) => command.type === 'collaboration.subscribe')!
    );
    await vi.advanceTimersByTimeAsync(130_001);
    expect(outcome).toBe('pending');
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ status: 499 });
    socket.disconnect();
  });

  it('does not let a late admission receipt overwrite a newer completed projection', async () => {
    vi.resetModules();
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const runtime = await import('@keeco/plugins/builtin/sessions/client/api/collaborationRuntime');
    const onRun = vi.fn();
    const result = runtime.sendCollaborationMessage({ message: 'start' } as never, { onRun });
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    await vi.waitFor(() => expect(sentCommands(socket).length).toBe(1));
    const run = activityConversation('late-admission', 'completed-before-ack');
    runtime.primeCollaborationRun({
      ...run,
      status: 'succeeded',
      updatedAt: '2026-08-20T12:00:02Z',
      presentation: { ...activePresentation, lifecycle: 'terminal', allowedActions: [] }
    });
    socket.receive({
      version: 1,
      kind: 'ack',
      correlationId: sentCommands(socket)[0]!.id,
      payload: { collaborationId: run.collaborationId, runId: run.runId, run }
    });
    await expect(result).resolves.toMatchObject({ status: 'succeeded' });
    expect(onRun).toHaveBeenCalledWith(expect.objectContaining({ status: 'succeeded' }));
    socket.disconnect();
  });
  it('cancels the admitted run when the user stops before the admission receipt arrives', async () => {
    vi.resetModules();
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const runtime = await import('@keeco/plugins/builtin/sessions/client/api/collaborationRuntime');
    const controller = new AbortController();
    const onRun = vi.fn();
    const result = runtime.sendCollaborationMessage(
      { message: 'start' } as never,
      { onRun },
      { signal: controller.signal }
    );
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    await vi.waitFor(() => expect(sentCommands(socket).length).toBe(1));
    const command = sentCommands(socket)[0]!;
    controller.abort();
    const run = activityConversation('cancel-admission', 'admitted-to-stop');
    socket.receive({
      version: 1,
      kind: 'ack',
      correlationId: command.id,
      payload: { collaborationId: run.collaborationId, runId: run.runId, run }
    });
    await vi.waitFor(() =>
      expect(sentCommands(socket).some((item) => item.type === 'run.cancel')).toBe(true)
    );
    const cancel = sentCommands(socket).find((item) => item.type === 'run.cancel')!;
    expect(JSON.parse(socket.sent.at(-1)!)).toMatchObject({
      collaborationId: run.collaborationId,
      runId: run.runId
    });
    socket.receive({
      version: 1,
      kind: 'ack',
      correlationId: cancel.id,
      payload: {
        state: 'cancelled',
        presentation: { ...activePresentation, lifecycle: 'terminal', allowedActions: [] },
        updatedAt: '2026-08-20T12:00:01Z'
      }
    });
    await expect(result).resolves.toMatchObject({ status: 'cancelled', runId: run.runId });
    expect(onRun).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }));
    socket.disconnect();
  });

  it('does not send an admission that was already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    vi.stubGlobal('WebSocket', FakeWebSocket);
    await expect(
      sendCollaborationMessage(
        { message: 'stopped' } as never,
        { onRun: vi.fn() },
        { signal: controller.signal }
      )
    ).rejects.toMatchObject({ status: 499 });
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it('ignores non-object messages and invalid event cursors without losing valid events', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const channel = new CollaborationRuntimeChannel();
    const runs: CollaborationRunView[] = [];
    const stop = channel.subscribe('invalid-wire', { onRun: (run) => runs.push(run) });
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    await vi.waitFor(() => expect(sentCommands(socket).length).toBe(1));
    acknowledge(socket, sentCommands(socket)[0]!);
    for (const value of [null, [], 1, 'invalid']) expect(() => socket.receive(value)).not.toThrow();
    const run = activityConversation('invalid-wire', 'run-wire');
    const event = {
      version: 1,
      kind: 'event',
      type: 'run.snapshot',
      collaborationId: run.collaborationId,
      runId: run.runId,
      payload: run
    };
    for (const sequence of [undefined, -1, 0, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      socket.receive({ ...event, sequence });
    }
    expect(runs).toHaveLength(0);
    socket.receive({ ...event, sequence: 1 });
    expect(runs.at(-1)?.runId).toBe(run.runId);
    stop();
  });

  it('does not let a failing view prevent other subscribers from receiving durable state', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const channel = new CollaborationRuntimeChannel();
    const broken = channel.subscribe('isolated-view', {
      onRun: () => {
        throw new Error('render callback');
      }
    });
    const received = vi.fn();
    const stop = channel.subscribe('isolated-view', { onRun: received });
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    await vi.waitFor(() => expect(sentCommands(socket).length).toBe(1));
    acknowledge(socket, sentCommands(socket)[0]!);
    const run = activityConversation('isolated-view', 'isolated-run');
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'run.snapshot',
      collaborationId: run.collaborationId,
      runId: run.runId,
      sequence: 1,
      payload: run
    });
    expect(received).toHaveBeenCalledWith(expect.objectContaining({ runId: run.runId }));
    expect(warning).toHaveBeenCalled();
    broken();
    stop();
    warning.mockRestore();
  });

  it('keeps terminal state when a delayed planning event is replayed', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const channel = new CollaborationRuntimeChannel();
    const run = activityConversation('terminal-replay', 'terminal-run');
    run.status = 'succeeded';
    run.presentation = { ...activePresentation, lifecycle: 'terminal', allowedActions: [] };
    channel.primeRun(run);
    const received = vi.fn();
    const stop = channel.subscribe(run.collaborationId, { onRun: received });
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    await vi.waitFor(() => expect(sentCommands(socket).length).toBe(1));
    acknowledge(socket, sentCommands(socket)[0]!);
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'run.planning',
      collaborationId: run.collaborationId,
      runId: run.runId,
      sequence: 1,
      occurredAt: run.updatedAt,
      payload: { state: 'planning' }
    });
    expect(channel.snapshot(run.collaborationId, run.runId)?.status).toBe('succeeded');
    expect(received).toHaveBeenCalledTimes(1);
    stop();
  });

  it('cleans up a command whose socket send throws so it cannot be replayed later', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const channel = new CollaborationRuntimeChannel();
    const stop = channel.observeStatus(() => undefined);
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    const send = vi.spyOn(socket, 'send').mockImplementationOnce(() => {
      throw new Error('send failed');
    });
    await expect(
      channel.command('message.send', 'collaboration', {}, { id: 'send-failed' })
    ).rejects.toMatchObject({ status: 0 });
    send.mockRestore();
    socket.disconnect();
    await vi.waitFor(() => expect(FakeWebSocket.instances.length).toBe(2), { timeout: 2000 });
    const recovered = FakeWebSocket.instances[1]!;
    recovered.open();
    await Promise.resolve();
    expect(sentCommands(recovered).some((command) => command.id === 'send-failed')).toBe(false);
    stop();
  });

  it('delivers revised goal snapshots through completion without replaying old events', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const channel = new CollaborationRuntimeChannel();
    const run = activityConversation('revised-goal-collaboration', 'revised-goal-run');
    run.goalProgress = {
      id: run.goal.id,
      sourceRunId: 'inner-goal-run',
      revision: 3,
      version: 22,
      state: 'active',
      title: '分析提议',
      total: 2,
      accepted: 0,
      checks: 0,
      artifactRequired: false,
      verificationScope: '逐项复核',
      tasks: [
        {
          id: 'delivery',
          revision: 3,
          objective: '说明需要补齐的信息',
          criteria: ['两项提议的信息完整'],
          dependsOn: ['analysis'],
          assignee: '主持人',
          state: 'running',
          attempt: 0
        },
        {
          id: 'analysis',
          revision: 1,
          objective: '分析两项提议',
          criteria: ['分别列出信息缺口'],
          dependsOn: [],
          assignee: '事项助手',
          state: 'running',
          attempt: 1
        }
      ]
    };
    const onRun = vi.fn();
    const stop = channel.subscribe(run.collaborationId, { onRun });
    const socket = FakeWebSocket.instances[0];
    socket.open();
    await vi.waitFor(() =>
      expect(sentCommands(socket).some((item) => item.type === 'collaboration.subscribe')).toBe(
        true
      )
    );
    acknowledge(
      socket,
      sentCommands(socket).find((item) => item.type === 'collaboration.subscribe')!
    );
    const event = {
      version: 1,
      kind: 'event',
      type: 'run.snapshot',
      id: 'revised-goal-running',
      scope: 'collaboration',
      collaborationId: run.collaborationId,
      runId: run.runId,
      sequence: 1,
      payload: run
    };
    socket.receive(event);
    expect(onRun).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ goalProgress: run.goalProgress })
    );
    const completed: CollaborationRunView = {
      ...run,
      status: 'succeeded',
      updatedAt: '2026-08-20T12:01:00Z',
      presentation: { ...activePresentation, lifecycle: 'terminal', stage: 3, allowedActions: [] },
      goalProgress: {
        ...run.goalProgress,
        version: 25,
        state: 'completed',
        accepted: 2,
        checks: 2,
        tasks: run.goalProgress.tasks.map((task) => ({ ...task, state: 'accepted' }))
      }
    };
    socket.receive({ ...event, id: 'revised-goal-completed', sequence: 2, payload: completed });
    socket.receive(event);
    expect(onRun).toHaveBeenCalledTimes(2);
    expect(onRun).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'succeeded', goalProgress: completed.goalProgress })
    );
    const late = vi.fn();
    const stopLate = channel.subscribe(run.collaborationId, { onRun: late });
    expect(late).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ goalProgress: completed.goalProgress })
    );
    stopLate();
    stop();
  });

  it('delivers and replays collaboration titles independently of run snapshots', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const channel = new CollaborationRuntimeChannel();
    const onTitle = vi.fn();
    const onRun = vi.fn();
    const stop = channel.subscribe('title-collaboration', { onRun, onTitle });
    const socket = FakeWebSocket.instances[0];
    socket.open();
    await vi.waitFor(() =>
      expect(
        sentCommands(socket).some((command) => command.type === 'collaboration.subscribe')
      ).toBe(true)
    );
    acknowledge(
      socket,
      sentCommands(socket).find((command) => command.type === 'collaboration.subscribe')!
    );
    const event = {
      version: 1,
      kind: 'event',
      type: 'collaboration.title.updated',
      id: 'title-event',
      scope: 'collaboration',
      collaborationId: 'title-collaboration',
      sequence: 7,
      payload: { title: '会议纪要与待办', tool: 'title_gen' }
    };
    socket.receive(event);
    socket.receive(event);
    expect(onTitle).toHaveBeenCalledExactlyOnceWith('会议纪要与待办');
    expect(onRun).not.toHaveBeenCalled();
    const late = vi.fn();
    const stopLate = channel.subscribe('title-collaboration', { onRun, onTitle: late });
    expect(late).toHaveBeenCalledExactlyOnceWith('会议纪要与待办');
    stopLate();
    stop();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    FakeWebSocket.instances = [];
  });

  it('keeps run-scoped cleanup after business completion and rejects stale or falsely confirmed events', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const channel = new CollaborationRuntimeChannel();
    const base = activityConversation('lifecycle-collaboration', 'lifecycle-run');
    const stop = channel.subscribe(base.collaborationId, { onRun: () => undefined });
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    await vi.waitFor(() =>
      expect(sentCommands(socket).some((item) => item.type === 'collaboration.subscribe')).toBe(
        true
      )
    );
    acknowledge(
      socket,
      sentCommands(socket).find((item) => item.type === 'collaboration.subscribe')!
    );
    channel.primeRun({
      ...base,
      status: 'succeeded',
      steps: [],
      presentation: { ...activePresentation, lifecycle: 'terminal', allowedActions: [] }
    });
    const transitions = ['requested', 'waiting_boundary', 'quiescing', 'draining', 'draining'].map(
      (phase, index) => ({
        revision: index + 1,
        phase,
        settlement: index === 4 ? 'attention_required' : 'pending',
        occurredAt: base.createdAt
      })
    );
    const activity = {
      activityId: 'cleanup-public',
      parentActivityId: 'run-parent',
      revision: 1,
      scope: 'run',
      kind: 'plugin',
      status: 'running',
      title: '文献检索',
      lifecycle: {
        usageId: 'usage-public',
        action: 'detach',
        phase: 'draining',
        settlement: 'attention_required',
        reason: 'execution_end',
        attentionCode: 'cancel_unconfirmed',
        transitions
      }
    };
    const send = (sequence: number, item: typeof activity) =>
      socket.receive({
        version: 1,
        kind: 'event',
        type: 'activity.upsert',
        id: `lifecycle-${sequence}`,
        scope: 'collaboration',
        collaborationId: base.collaborationId,
        runId: base.runId,
        sequence,
        payload: {
          scope: 'run',
          activityId: item.activityId,
          parentActivityId: item.parentActivityId,
          revision: item.revision,
          epoch: 1,
          activity: item
        }
      });
    send(1, activity);
    expect(channel.snapshot(base.collaborationId, base.runId)).toMatchObject({
      status: 'succeeded',
      steps: [],
      activities: [
        { scope: 'run', status: 'running', lifecycle: { settlement: 'attention_required' } }
      ]
    });
    // A nominal success without a release confirmation is invalid, even at a newer revision.
    send(2, { ...activity, revision: 2, status: 'succeeded' });
    expect(channel.snapshot(base.collaborationId, base.runId)?.activities?.[0]?.revision).toBe(1);
    send(3, activity);
    const merged = channel.primeRun({
      ...base,
      activities: [],
      steps: [],
      updatedAt: '2026-08-20T11:00:00Z'
    });
    expect(merged.status).toBe('succeeded');
    expect(merged.activities).toHaveLength(1);
    expect(merged.steps).toHaveLength(0);
    expect(merged).not.toHaveProperty('outputDeltas');
    stop();
  });

  it('accepts the durable admission snapshot without waiting for a worker event', () => {
    const run = {
      collaborationId: 'collaboration-1',
      runId: 'run-1',
      status: 'received',
      presentation: activePresentation,
      strategy: 'adaptive',
      goal: { id: 'goal-1', title: '整理会议纪要', outcome: '', successCriteria: [] },
      steps: [],
      usage: { tokens: 0, costMicros: 0, maxTokens: 0, maxCostMicros: 0, handoffs: 0, replans: 0 },
      createdAt: '2026-08-18T12:00:00Z',
      updatedAt: '2026-08-18T12:00:00Z'
    };

    expect(admittedRunFromAck({ run }, 'collaboration-1', 'run-1')).toEqual({
      ...run,
      collaborationMode: 'adaptive'
    });
    expect(admittedRunFromAck({ run }, 'another-collaboration', 'run-1')).toBeUndefined();
    expect(
      admittedRunFromAck(
        { run: { ...run, collaborationMode: 'fixed-dag' } },
        'collaboration-1',
        'run-1'
      )
    ).toBeUndefined();
  });

  it('normalizes historical terminal snapshots whose empty actions were encoded as null', () => {
    const run = {
      ...activityConversation('historical-collaboration', 'historical-run'),
      status: 'succeeded' as const,
      presentation: {
        ...activePresentation,
        lifecycle: 'terminal' as const,
        stage: 3,
        allowedActions: null
      }
    };

    expect(
      admittedRunFromAck({ run }, run.collaborationId, run.runId)?.presentation.allowedActions
    ).toEqual([]);
  });

  it('accepts a durable paused snapshot and its exact continue action', () => {
    const run = {
      collaborationId: 'collaboration-paused',
      runId: 'run-paused',
      status: 'paused',
      presentation: {
        lifecycle: 'waiting',
        stage: 2,
        label: '执行已暂停',
        detail: '可从当前位置继续执行',
        activity: '执行已暂停',
        tone: 'waiting',
        allowedActions: ['continue', 'cancel']
      },
      strategy: 'supervisor',
      goal: { id: 'goal-paused', title: '整理会议纪要', outcome: '', successCriteria: [] },
      steps: [],
      usage: {
        tokens: 10,
        costMicros: 0,
        maxTokens: 0,
        maxCostMicros: 0,
        handoffs: 0,
        replans: 0
      },
      deadline: '2026-08-21T13:00:10Z',
      pauseRequestedAt: '2026-08-21T12:00:00Z',
      pausedAt: '2026-08-21T12:00:01Z',
      totalPausedMillis: 9_000,
      createdAt: '2026-08-21T11:00:00Z',
      updatedAt: '2026-08-21T12:00:01Z'
    };

    expect(admittedRunFromAck({ run }, run.collaborationId, run.runId)).toEqual({
      ...run,
      collaborationMode: 'adaptive'
    });
  });

  it('replays an unacknowledged durable command with the same command identity after reconnect', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const channel = new CollaborationRuntimeChannel();
    const result = channel.command(
      'run.start',
      'collaboration',
      { input: { text: '整理会议纪要' }, collaborationMode: 'focused' },
      { id: 'stable-command-1' }
    );
    const firstSocket = FakeWebSocket.instances[0];
    firstSocket.open();
    await vi.advanceTimersByTimeAsync(0);
    const firstCommand = sentCommands(firstSocket).find((command) => command.type === 'run.start');
    expect(firstCommand?.id).toBe('stable-command-1');
    expect(
      (firstCommand as { payload?: { collaborationMode?: string } })?.payload?.collaborationMode
    ).toBe('focused');

    firstSocket.disconnect();
    await vi.advanceTimersByTimeAsync(1_000);
    const secondSocket = FakeWebSocket.instances[1];
    expect(secondSocket).toBeTruthy();
    secondSocket.open();
    await vi.advanceTimersByTimeAsync(0);
    const replayed = sentCommands(secondSocket).find((command) => command.type === 'run.start');
    expect(replayed?.id).toBe('stable-command-1');
    acknowledge(secondSocket, replayed!);
    await expect(result).resolves.toMatchObject({ correlationId: 'stable-command-1' });
  });

  it('uses one server subscription for multiple local consumers of the same Collaboration', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const firstController = new AbortController();
    const secondController = new AbortController();

    const first = subscribeCollaboration(
      'collaboration-1',
      firstController.signal,
      () => undefined
    );
    const socket = FakeWebSocket.instances[0];
    expect(socket).toBeTruthy();
    socket.open();

    await vi.waitFor(() => {
      expect(
        sentCommands(socket).filter((command) => command.type === 'collaboration.subscribe')
      ).toHaveLength(1);
    });
    expect(sentCommands(socket).some((command) => command.type === 'connection.resume')).toBe(
      false
    );
    acknowledge(
      socket,
      sentCommands(socket).find((command) => command.type === 'collaboration.subscribe')!
    );

    const second = subscribeCollaboration(
      'collaboration-1',
      secondController.signal,
      () => undefined
    );
    await Promise.resolve();
    expect(
      sentCommands(socket).filter((command) => command.type === 'collaboration.subscribe')
    ).toHaveLength(1);

    firstController.abort();
    await first;
    expect(
      sentCommands(socket).filter((command) => command.type === 'collaboration.unsubscribe')
    ).toHaveLength(0);

    secondController.abort();
    await second;
    await vi.waitFor(() => {
      expect(
        sentCommands(socket).filter((command) => command.type === 'collaboration.unsubscribe')
      ).toHaveLength(1);
    });
    acknowledge(
      socket,
      sentCommands(socket).find((command) => command.type === 'collaboration.unsubscribe')!
    );
  });

  it('delivers durable planning progress through the long-lived Collaboration subscription', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const controller = new AbortController();
    const progress: Array<{ sequence: number; message: string }> = [];
    const subscription = subscribeCollaboration('collaboration-progress', controller.signal, {
      onRun: () => undefined,
      onProgress: (item) => progress.push(item)
    });
    const socket = FakeWebSocket.instances[0];
    expect(socket).toBeTruthy();
    socket.open();
    await vi.waitFor(() =>
      expect(
        sentCommands(socket).some((command) => command.type === 'collaboration.subscribe')
      ).toBe(true)
    );
    acknowledge(
      socket,
      sentCommands(socket).find((command) => command.type === 'collaboration.subscribe')!
    );

    socket.receive({
      version: 1,
      kind: 'event',
      type: 'run.planning',
      id: 'event-progress-18',
      scope: 'collaboration',
      collaborationId: 'collaboration-progress',
      runId: 'run-progress',
      sequence: 18,
      payload: { state: 'planning' }
    });

    expect(progress).toEqual([
      { sequence: 18, message: '正在理解你的需求…', runId: 'run-progress', phase: 'analyzing' }
    ]);
    controller.abort();
    await subscription;
    socket.disconnect();
  });

  it('delivers content-free context compaction through the lifecycle channel', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const channel = new CollaborationRuntimeChannel();
    const onLifecycle = vi.fn();
    const stop = channel.subscribe('context-compaction-collaboration', {
      onRun: () => undefined,
      onLifecycle
    });
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    await vi.waitFor(() =>
      expect(sentCommands(socket).some((item) => item.type === 'collaboration.subscribe')).toBe(
        true
      )
    );
    acknowledge(
      socket,
      sentCommands(socket).find((item) => item.type === 'collaboration.subscribe')!
    );

    socket.receive({
      version: 1,
      kind: 'event',
      type: 'lifecycle.event',
      id: 'event-context-compaction-21',
      scope: 'collaboration',
      collaborationId: 'context-compaction-collaboration',
      sequence: 21,
      occurredAt: '2026-08-30T10:00:00Z',
      payload: {
        lifecycle: 'context.compaction',
        cycleId: 'cmp_0123456789abcdef0123456789abcdef',
        stage: 'completed',
        trigger: 'manual',
        dropped: { conversationTurns: 4, observations: 2 },
        memory: { status: 'updated' }
      }
    });

    expect(onLifecycle).toHaveBeenCalledExactlyOnceWith({
      id: 'event-context-compaction-21',
      sequence: 21,
      occurredAt: '2026-08-30T10:00:00Z',
      lifecycle: 'context.compaction',
      cycleId: 'cmp_0123456789abcdef0123456789abcdef',
      stage: 'completed',
      trigger: 'manual',
      dropped: { conversationTurns: 4, observations: 2 },
      memory: { status: 'updated' }
    });

    socket.receive({
      version: 1,
      kind: 'event',
      type: 'lifecycle.event',
      id: 'event-context-compaction-22',
      scope: 'collaboration',
      collaborationId: 'context-compaction-collaboration',
      runId: 'context-compaction-run',
      sequence: 22,
      payload: {
        lifecycle: 'context.compaction',
        cycleId: 'cmp_0123456789abcdef0123456789abcdef',
        stage: 'completed',
        trigger: 'host_round',
        dropped: { conversationTurns: 1, observations: 0 },
        memory: { status: 'updated' },
        text: 'private text'
      }
    });
    expect(onLifecycle).toHaveBeenCalledTimes(1);
    stop();
  });

  it('sends explicit context compaction as a content-free collaboration command', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const compacted = compactCollaborationContext('  collaboration-manual-compact  ');
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    await vi.waitFor(() =>
      expect(sentCommands(socket).some((item) => item.type === 'context.compact')).toBe(true)
    );
    const command = socket.sent
      .map((raw) => JSON.parse(raw) as Record<string, unknown>)
      .find((item) => item.type === 'context.compact')!;
    expect(command).toMatchObject({
      kind: 'command',
      scope: 'collaboration',
      collaborationId: 'collaboration-manual-compact',
      payload: {}
    });
    expect(command).not.toHaveProperty('runId');
    socket.receive({
      version: 1,
      kind: 'ack',
      type: 'command.accepted',
      id: `ack:${String(command.id)}`,
      scope: 'collaboration',
      collaborationId: 'collaboration-manual-compact',
      runId: 'run-terminal',
      correlationId: command.id,
      payload: {
        accepted: true,
        created: true,
        collaborationId: 'collaboration-manual-compact',
        runId: 'run-terminal',
        cycleId: 'cmp_0123456789abcdef0123456789abcdef',
        memoryStatus: 'updated'
      }
    });
    await expect(compacted).resolves.toEqual({
      accepted: true,
      created: true,
      collaborationId: 'collaboration-manual-compact',
      runId: 'run-terminal',
      cycleId: 'cmp_0123456789abcdef0123456789abcdef',
      memoryStatus: 'updated'
    });
    socket.disconnect();
  });

  it.each([false, true])(
    'sends a stable input.append command with rich context: %s',
    async (rich) => {
      vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
      const materials = rich
        ? {
            userMessage: '请结合附件修改。',
            attachmentIds: ['file-1'],
            grants: [
              {
                documentId: 'document-1',
                version: 1,
                digest: 'a'.repeat(64),
                format: 'pptx' as const,
                slideId: 'slide-1'
              }
            ]
          }
        : {};
      const appended = appendCollaborationInput({
        collaborationId: ' collaboration-input ',
        expectedRunId: ' run-active ',
        mode: 'steer',
        source: 'meeting_transcript',
        text: ' 请把负责人改成王敏。 ',
        clientMessageId: 'meeting-segment-7',
        commandId: 'append-command-7',
        ...materials
      });
      await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
      const socket = FakeWebSocket.instances[0]!;
      socket.open();
      await vi.waitFor(() =>
        expect(sentCommands(socket).some((item) => item.type === 'input.append')).toBe(true)
      );
      const command = socket.sent
        .map((raw) => JSON.parse(raw) as Record<string, unknown>)
        .find((item) => item.type === 'input.append')!;
      expect(command).toMatchObject({
        id: 'append-command-7',
        scope: 'collaboration',
        collaborationId: 'collaboration-input',
        runId: 'run-active',
        payload: {
          mode: 'steer',
          source: 'meeting_transcript',
          clientMessageId: 'meeting-segment-7',
          input: { text: '请把负责人改成王敏。', ...materials }
        }
      });
      socket.receive({
        version: 1,
        kind: 'ack',
        type: 'command.accepted',
        id: 'ack:append-command-7',
        scope: 'collaboration',
        collaborationId: 'collaboration-input',
        runId: 'run-active',
        correlationId: 'append-command-7',
        payload: {
          accepted: true,
          created: true,
          collaborationId: 'collaboration-input',
          inputId: 'input-7',
          messageId: 'message-7',
          clientMessageId: 'meeting-segment-7',
          requestedMode: 'steer',
          delivery: 'next_step',
          status: 'pending',
          sourceRunId: 'run-active',
          targetRunId: 'run-active'
        }
      });
      await expect(appended).resolves.toMatchObject({
        inputId: 'input-7',
        delivery: 'next_step',
        sourceRunId: 'run-active',
        targetRunId: 'run-active'
      });
      socket.disconnect();
    }
  );

  it.each(['new', 'active'] as const)(
    'sends the same message contract when the runtime chooses %s execution',
    async (state) => {
      vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
      const onRun = vi.fn();
      const pending = sendCollaborationMessage(
        {
          requestKey: 'ordinary-message-command',
          collaborationId: 'message-collaboration',
          message: '请结合附件调整',
          attachmentIds: ['file-1']
        },
        { onRun }
      );
      await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
      const socket = FakeWebSocket.instances[0]!;
      socket.open();
      await vi.waitFor(() =>
        expect(sentCommands(socket).some((item) => item.type === 'message.send')).toBe(true)
      );
      const command = sentCommands(socket).find((item) => item.type === 'message.send')!;
      expect(command).toMatchObject({
        collaborationId: 'message-collaboration',
        payload: { input: { text: '请结合附件调整' }, attachmentIds: ['file-1'] }
      });
      expect((command as { payload?: unknown }).payload).not.toHaveProperty('mode');
      expect(command).not.toHaveProperty('runId');
      const run = activityConversation('message-collaboration', 'message-run');
      const receipt = {
        accepted: true,
        created: true,
        collaborationId: run.collaborationId,
        inputId: 'input-1',
        messageId: 'message-1',
        requestedMode: 'auto',
        delivery: 'next_step',
        status: 'pending',
        sourceRunId: run.runId,
        targetRunId: run.runId,
        createdAt: '2026-09-08T10:00:00Z'
      };
      socket.receive({
        version: 1,
        kind: 'ack',
        type: 'command.accepted',
        id: 'ack:ordinary-message-command',
        scope: 'collaboration',
        collaborationId: run.collaborationId,
        runId: run.runId,
        correlationId: 'ordinary-message-command',
        payload:
          state === 'active'
            ? receipt
            : { accepted: true, collaborationId: run.collaborationId, runId: run.runId, run }
      });
      await expect(pending).resolves.toMatchObject(state === 'active' ? receipt : run);
      expect(onRun).toHaveBeenCalledTimes(state === 'active' ? 0 : 1);
      socket.disconnect();
    }
  );

  it('transports the selected plugin mode and private execution context separately from the visible user message', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const onRun = vi.fn();
    const started = startCollaborationRun(
      {
        requestKey: 'office-review-command',
        runtimeMode: { id: 'opaque-plugin-mode', revision: 'plugin-revision-3' },
        message: '请修改所选内容。\n\n[办公文档修改请求]\n{"private":true}',
        userMessage: '请根据 1 条批注修改所选内容。'
      },
      { onRun }
    );
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    await vi.waitFor(() =>
      expect(sentCommands(socket).some((item) => item.type === 'run.start')).toBe(true)
    );
    const command = sentCommands(socket).find((item) => item.type === 'run.start')!;
    expect(command).toMatchObject({
      id: 'office-review-command',
      payload: {
        runtimeMode: { id: 'opaque-plugin-mode', revision: 'plugin-revision-3' },
        input: {
          text: '请修改所选内容。\n\n[办公文档修改请求]\n{"private":true}',
          userText: '请根据 1 条批注修改所选内容。'
        }
      }
    });
    const run = activityConversation('office-review-collaboration', 'office-review-run');
    run.runtimeMode = {
      id: 'opaque-plugin-mode',
      revision: 'plugin-revision-3',
      name: '文档复核',
      summary: '复核文档后交付',
      mechanism: { name: 'Review', idea: '独立复核后交付' },
      packageKey: 'vendor.document-review',
      providerVersion: '3'
    };
    socket.receive({
      version: 1,
      kind: 'ack',
      type: 'command.accepted',
      id: 'ack:office-review-command',
      scope: 'collaboration',
      collaborationId: run.collaborationId,
      runId: run.runId,
      correlationId: 'office-review-command',
      payload: {
        accepted: true,
        collaborationId: run.collaborationId,
        runId: run.runId,
        run
      }
    });
    await expect(started).resolves.toMatchObject({
      runId: run.runId,
      runtimeMode: run.runtimeMode
    });
    expect(onRun).toHaveBeenCalledWith(
      expect.objectContaining({ runId: run.runId, runtimeMode: run.runtimeMode })
    );
    socket.disconnect();
  });

  it('rejects an invalid append mode before opening the runtime channel', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    await expect(
      appendCollaborationInput({
        collaborationId: 'collaboration-input',
        mode: 'interrupt-now' as never,
        text: '不应发送'
      })
    ).rejects.toMatchObject({ body: { code: 'collaboration_input_invalid' } });
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it('publishes connecting, connected, disconnected, and reconnecting transport states', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const channel = new CollaborationRuntimeChannel();
    const states: string[] = [];

    const stop = channel.observeStatus((status) => states.push(status));
    expect(states).toEqual(['disconnected', 'connecting']);

    const firstSocket = FakeWebSocket.instances[0];
    firstSocket.open();
    expect(states.at(-1)).toBe('connected');

    firstSocket.disconnect();
    expect(states.at(-1)).toBe('disconnected');

    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(states.at(-1)).toBe('reconnecting');
    stop();
  });

  it('closes an idle transport and does not reconnect after its final observer leaves', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const channel = new CollaborationRuntimeChannel();

    const stop = channel.observeStatus(() => undefined);
    const socket = FakeWebSocket.instances[0];
    socket.open();
    stop();

    expect(socket.readyState).toBe(FakeWebSocket.CLOSED);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('applies durable output.delta events immediately without waiting for another snapshot', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const channel = new CollaborationRuntimeChannel();
    const runs: Array<{ steps: Array<{ outputDeltas?: Array<{ text: string }> }> }> = [];
    channel.subscribe('collaboration-delta', {
      onRun: (run) => runs.push(run)
    });
    const socket = FakeWebSocket.instances[0];
    socket.open();
    await vi.waitFor(() =>
      expect(
        sentCommands(socket).some((command) => command.type === 'collaboration.subscribe')
      ).toBe(true)
    );
    acknowledge(
      socket,
      sentCommands(socket).find((command) => command.type === 'collaboration.subscribe')!
    );
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'run.snapshot',
      id: 'event-1',
      scope: 'collaboration',
      collaborationId: 'collaboration-delta',
      runId: 'run-delta',
      sequence: 1,
      occurredAt: '2026-08-18T12:00:00Z',
      payload: {
        collaborationId: 'collaboration-delta',
        runId: 'run-delta',
        status: 'running',
        presentation: activePresentation,
        strategy: 'direct',
        goal: { id: 'goal-1', title: '测试', outcome: '', successCriteria: [] },
        steps: [
          {
            id: 'step-1',
            role: 'synthesize',
            status: 'running',
            agentName: '智能体',
            attempt: 1,
            dependsOn: []
          }
        ],
        usage: {
          tokens: 0,
          costMicros: 0,
          maxTokens: 0,
          maxCostMicros: 0,
          handoffs: 0,
          replans: 0
        },
        createdAt: '2026-08-18T12:00:00Z',
        updatedAt: '2026-08-18T12:00:00Z'
      }
    });
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'output.delta',
      id: 'event-2',
      scope: 'collaboration',
      collaborationId: 'collaboration-delta',
      runId: 'run-delta',
      sequence: 2,
      occurredAt: '2026-08-18T12:00:01Z',
      payload: { stepId: 'step-1', index: 1, turn: 1, channel: 'reasoning', delta: '先核对' }
    });
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'output.delta',
      id: 'event-3',
      scope: 'collaboration',
      collaborationId: 'collaboration-delta',
      runId: 'run-delta',
      sequence: 3,
      occurredAt: '2026-08-18T12:00:02Z',
      payload: { stepId: 'step-1', index: 1, turn: 1, channel: 'answer', delta: '实时内容' }
    });

    expect(runs.at(-1)?.steps[0]?.outputDeltas).toEqual([
      expect.objectContaining({ sequence: 2, kind: 'reasoning', text: '先核对' }),
      expect.objectContaining({ sequence: 3, kind: 'answer', text: '实时内容' })
    ]);
  });

  it('applies activity upserts immediately and ignores duplicate or stale revisions', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const channel = new CollaborationRuntimeChannel();
    const runs: CollaborationRunView[] = [];
    channel.subscribe('collaboration-activity-upsert', {
      onRun: (run) => runs.push(run)
    });
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    await vi.waitFor(() =>
      expect(
        sentCommands(socket).some((command) => command.type === 'collaboration.subscribe')
      ).toBe(true)
    );
    acknowledge(
      socket,
      sentCommands(socket).find((command) => command.type === 'collaboration.subscribe')!
    );
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'run.snapshot',
      id: 'event-activity-snapshot',
      scope: 'collaboration',
      collaborationId: 'collaboration-activity-upsert',
      runId: 'run-activity-upsert',
      sequence: 1,
      payload: activityConversation(
        'collaboration-activity-upsert',
        'run-activity-upsert',
        activityPayload(1, 'running').activity as CollaborationRunActivityView
      )
    });
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'activity.upsert',
      id: 'event-activity-upsert-2',
      scope: 'collaboration',
      collaborationId: 'collaboration-activity-upsert',
      runId: 'run-activity-upsert',
      sequence: 2,
      occurredAt: '2026-08-20T12:00:02Z',
      payload: activityPayload(2, 'succeeded')
    });
    expect(runs.at(-1)?.steps[0]?.agentLoop?.turns[0]?.steps[0]).toMatchObject({
      activityId: 'activity-public-1',
      revision: 2,
      status: 'succeeded',
      title: '检索公开资料',
      surfaces: ['card', 'link']
    });
    const notifications = runs.length;

    for (const [eventSequence, revision] of [
      [3, 1],
      [4, 2]
    ] as const) {
      socket.receive({
        version: 1,
        kind: 'event',
        type: 'activity.upsert',
        id: `event-activity-stale-${eventSequence}`,
        scope: 'collaboration',
        collaborationId: 'collaboration-activity-upsert',
        runId: 'run-activity-upsert',
        sequence: eventSequence,
        payload: activityPayload(revision, 'running')
      });
    }
    expect(runs).toHaveLength(notifications);
    expect(
      channel.snapshot('collaboration-activity-upsert', 'run-activity-upsert')?.steps[0]
    ).toMatchObject({ agentLoop: { turns: [{ steps: [{ revision: 2, status: 'succeeded' }] }] } });
  });

  it('moves an upgraded tool activity from the run lane into its model step', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const channel = new CollaborationRuntimeChannel();
    channel.subscribe('collaboration-tool-owner', { onRun: vi.fn() });
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    await vi.waitFor(() =>
      expect(
        sentCommands(socket).some((command) => command.type === 'collaboration.subscribe')
      ).toBe(true)
    );
    acknowledge(
      socket,
      sentCommands(socket).find((command) => command.type === 'collaboration.subscribe')!
    );
    const run = activityConversation('collaboration-tool-owner', 'run-tool-owner');
    const legacy = activityPayload(1, 'running').activity;
    run.activities = [
      {
        scope: 'run',
        activityId: legacy.activityId,
        parentActivityId: 'run:native',
        revision: legacy.revision,
        kind: legacy.kind,
        status: legacy.status,
        subject: legacy.subject,
        operation: legacy.operation,
        title: legacy.title,
        surfaces: legacy.surfaces
      } as CollaborationRunActivityView
    ];
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'run.snapshot',
      id: 'tool-owner-snapshot',
      scope: 'collaboration',
      collaborationId: run.collaborationId,
      runId: run.runId,
      sequence: 1,
      payload: run
    });
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'activity.upsert',
      id: 'tool-owner-upsert',
      scope: 'collaboration',
      collaborationId: run.collaborationId,
      runId: run.runId,
      sequence: 2,
      payload: { ...activityPayload(2, 'succeeded'), scope: 'step', epoch: 1 }
    });
    const current = channel.snapshot(run.collaborationId, run.runId);
    expect(current?.activities).toEqual([]);
    expect(current?.steps[0]?.agentLoop?.turns[0]?.steps).toMatchObject([
      { activityId: 'activity-public-1', status: 'succeeded', revision: 2 }
    ]);
  });

  it('buffers an activity event that arrives before its recovery snapshot', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const channel = new CollaborationRuntimeChannel();
    const runs: CollaborationRunView[] = [];
    channel.subscribe('collaboration-activity-buffer', {
      onRun: (run) => runs.push(run)
    });
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    await vi.waitFor(() =>
      expect(
        sentCommands(socket).some((command) => command.type === 'collaboration.subscribe')
      ).toBe(true)
    );
    acknowledge(
      socket,
      sentCommands(socket).find((command) => command.type === 'collaboration.subscribe')!
    );
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'activity.upsert',
      id: 'event-buffer-upsert',
      scope: 'collaboration',
      collaborationId: 'collaboration-activity-buffer',
      runId: 'run-activity-buffer',
      sequence: 1,
      payload: activityPayload(2, 'running')
    });
    expect(runs).toHaveLength(0);

    socket.receive({
      version: 1,
      kind: 'event',
      type: 'run.snapshot',
      id: 'event-buffer-snapshot',
      scope: 'collaboration',
      collaborationId: 'collaboration-activity-buffer',
      runId: 'run-activity-buffer',
      sequence: 2,
      payload: activityConversation('collaboration-activity-buffer', 'run-activity-buffer')
    });
    expect(runs.at(-1)?.steps[0]?.agentLoop?.turns[0]?.steps[0]).toMatchObject({
      activityId: 'activity-public-1',
      revision: 2,
      kind: 'tool',
      status: 'running'
    });
  });

  it('replays the authoritative Agent execution golden trace through event-before-snapshot and duplicates', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const fixture = loadAgentExecutionGoldenFixture();
    const channel = new CollaborationRuntimeChannel();
    const runs: CollaborationRunView[] = [];
    channel.subscribe(goldenCollaborationId, {
      onRun: (run) => runs.push(run)
    });
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    await vi.waitFor(() =>
      expect(
        sentCommands(socket).some((command) => command.type === 'collaboration.subscribe')
      ).toBe(true)
    );
    acknowledge(
      socket,
      sentCommands(socket).find((command) => command.type === 'collaboration.subscribe')!
    );

    const events = fixture.folds.flatMap((fold) => fold.events);
    for (const event of events) {
      socket.receive(goldenEnvelope(event));
      if (event.sequence === 7) {
        const notifications = runs.length;
        socket.receive(goldenEnvelope(events.find((candidate) => candidate.sequence === 5)!));
        expect(runs).toHaveLength(notifications);
      }
    }

    const final = channel.snapshot(goldenCollaborationId, goldenRunId)!;
    expect(final.status).toBe(fixture.final.status);
    expect(final.result).toEqual({ answer: fixture.final.result });
    expect(
      final.steps.map(({ id, role, status, dependsOn }) => ({ id, role, status, dependsOn }))
    ).toEqual([
      { id: 'step-meeting', role: 'delegate', status: 'succeeded', dependsOn: [] },
      { id: 'step-finance', role: 'delegate', status: 'succeeded', dependsOn: [] },
      {
        id: 'step-synthesis',
        role: 'synthesize',
        status: 'succeeded',
        dependsOn: ['step-meeting', 'step-finance']
      }
    ]);
    expect(
      final.steps.flatMap((step) => step.agentLoop?.turns.flatMap((turn) => turn.steps) ?? [])
    ).toEqual([
      expect.objectContaining({ kind: 'skill', status: 'succeeded', revision: 2 }),
      expect.objectContaining({ kind: 'tool', status: 'succeeded', revision: 2 }),
      expect.objectContaining({ kind: 'plugin', status: 'succeeded', revision: 2 }),
      expect.objectContaining({ kind: 'skill', status: 'succeeded', revision: 2 })
    ]);
    expect(final.steps[2]?.outputDeltas).toEqual([
      expect.objectContaining({ sequence: 8, text: '正在汇总两位智能体的结果。' })
    ]);
    expect(
      sessionStorage.getItem(`tlaic.collaboration-runtime.cursor.${goldenCollaborationId}`)
    ).toBe('13');
    sessionStorage.removeItem(`tlaic.collaboration-runtime.cursor.${goldenCollaborationId}`);
  });

  it('keeps a removed activity tombstoned across stale REST primes and event replay', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const channel = new CollaborationRuntimeChannel();
    const runs: CollaborationRunView[] = [];
    channel.subscribe('collaboration-activity-remove', {
      onRun: (run) => runs.push(run)
    });
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    await vi.waitFor(() =>
      expect(
        sentCommands(socket).some((command) => command.type === 'collaboration.subscribe')
      ).toBe(true)
    );
    acknowledge(
      socket,
      sentCommands(socket).find((command) => command.type === 'collaboration.subscribe')!
    );
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'run.snapshot',
      id: 'event-remove-snapshot',
      scope: 'collaboration',
      collaborationId: 'collaboration-activity-remove',
      runId: 'run-activity-remove',
      sequence: 1,
      payload: activityConversation(
        'collaboration-activity-remove',
        'run-activity-remove',
        activityPayload(2, 'succeeded').activity as CollaborationRunActivityView
      )
    });
    const removal = activityPayload(3, 'succeeded');
    const removedPayload = {
      activityId: removal.activityId,
      parentActivityId: removal.parentActivityId,
      revision: removal.revision,
      stepId: removal.stepId,
      turn: removal.turn,
      sequence: removal.sequence
    };
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'activity.removed',
      id: 'event-remove-3',
      scope: 'collaboration',
      collaborationId: 'collaboration-activity-remove',
      runId: 'run-activity-remove',
      sequence: 2,
      payload: removedPayload
    });
    expect(runs.at(-1)?.steps[0]?.agentLoop).toBeUndefined();

    const primed = channel.primeRun(
      activityConversation(
        'collaboration-activity-remove',
        'run-activity-remove',
        activityPayload(2, 'running').activity as CollaborationRunActivityView
      )
    );
    expect(primed.steps[0]?.agentLoop).toBeUndefined();
    const notifications = runs.length;
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'activity.upsert',
      id: 'event-remove-stale-replay',
      scope: 'collaboration',
      collaborationId: 'collaboration-activity-remove',
      runId: 'run-activity-remove',
      sequence: 3,
      payload: activityPayload(2, 'running')
    });
    expect(runs).toHaveLength(notifications);
    expect(
      channel.snapshot('collaboration-activity-remove', 'run-activity-remove')?.steps[0]?.agentLoop
    ).toBeUndefined();
  });

  it('treats a higher activity epoch snapshot as authoritative and rejects old-epoch resurrection', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const channel = new CollaborationRuntimeChannel();
    const runs: CollaborationRunView[] = [];
    channel.subscribe('collaboration-activity-epoch', {
      onRun: (run) => runs.push(run)
    });
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    await vi.waitFor(() =>
      expect(
        sentCommands(socket).some((command) => command.type === 'collaboration.subscribe')
      ).toBe(true)
    );
    acknowledge(
      socket,
      sentCommands(socket).find((command) => command.type === 'collaboration.subscribe')!
    );

    const oldPayload = epochActivityPayload('activity-old', 1, 1, 1, 'succeeded');
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'run.snapshot',
      id: 'event-epoch-1',
      scope: 'collaboration',
      collaborationId: 'collaboration-activity-epoch',
      runId: 'run-activity-epoch',
      sequence: 1,
      payload: {
        ...activityConversation(
          'collaboration-activity-epoch',
          'run-activity-epoch',
          oldPayload.activity as CollaborationRunActivityView
        ),
        activityWindow: { epoch: 1, retained: 1, hasEarlier: false }
      }
    });

    const currentPayload = epochActivityPayload('activity-current', 2, 2, 1, 'running');
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'run.snapshot',
      id: 'event-epoch-2',
      scope: 'collaboration',
      collaborationId: 'collaboration-activity-epoch',
      runId: 'run-activity-epoch',
      sequence: 2,
      payload: {
        ...activityConversation(
          'collaboration-activity-epoch',
          'run-activity-epoch',
          currentPayload.activity as CollaborationRunActivityView
        ),
        activityWindow: { epoch: 2, retained: 1, hasEarlier: true }
      }
    });
    expect(runs.at(-1)?.steps[0]?.agentLoop?.turns.flatMap((turn) => turn.steps)).toEqual([
      expect.objectContaining({ activityId: 'activity-current' })
    ]);

    const notifications = runs.length;
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'activity.upsert',
      id: 'event-old-epoch-replay',
      scope: 'collaboration',
      collaborationId: 'collaboration-activity-epoch',
      runId: 'run-activity-epoch',
      sequence: 3,
      payload: epochActivityPayload('activity-old', 1, 1, 99, 'running')
    });
    expect(runs).toHaveLength(notifications);

    const primed = channel.primeRun(
      activityConversation(
        'collaboration-activity-epoch',
        'run-activity-epoch',
        oldPayload.activity as CollaborationRunActivityView
      )
    );
    expect(primed.activityWindow).toEqual({ epoch: 2, retained: 1, hasEarlier: true });
    expect(primed.steps[0]?.agentLoop?.turns.flatMap((turn) => turn.steps)).toEqual([
      expect.objectContaining({ activityId: 'activity-current' })
    ]);
  });

  it('projects direct planning output deltas into the visible run result', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const channel = new CollaborationRuntimeChannel();
    const results: string[] = [];
    channel.subscribe('collaboration-direct', {
      onRun: (run) => {
        const result = run.result as { answer?: string } | undefined;
        if (result?.answer) results.push(result.answer);
      }
    });
    const socket = FakeWebSocket.instances[0];
    socket.open();
    await vi.waitFor(() =>
      expect(
        sentCommands(socket).some((command) => command.type === 'collaboration.subscribe')
      ).toBe(true)
    );
    acknowledge(
      socket,
      sentCommands(socket).find((command) => command.type === 'collaboration.subscribe')!
    );
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'run.snapshot',
      id: 'event-direct-1',
      scope: 'collaboration',
      collaborationId: 'collaboration-direct',
      runId: 'run-direct',
      sequence: 1,
      payload: {
        collaborationId: 'collaboration-direct',
        runId: 'run-direct',
        status: 'planning',
        presentation: activePresentation,
        strategy: 'direct',
        goal: { id: 'goal-direct', title: '测试', outcome: '', successCriteria: [] },
        steps: [],
        usage: {
          tokens: 0,
          costMicros: 0,
          maxTokens: 0,
          maxCostMicros: 0,
          handoffs: 0,
          replans: 0
        },
        createdAt: '2026-08-18T12:00:00Z',
        updatedAt: '2026-08-18T12:00:00Z'
      }
    });
    for (const [sequence, delta] of [
      [2, '第一段'],
      [3, '第二段'],
      [4, '第三段']
    ] as const) {
      socket.receive({
        version: 1,
        kind: 'event',
        type: 'output.delta',
        id: `event-direct-${sequence}`,
        scope: 'collaboration',
        collaborationId: 'collaboration-direct',
        runId: 'run-direct',
        sequence,
        payload: {
          stepId: 'direct',
          index: sequence - 1,
          turn: 1,
          channel: 'answer',
          delta
        }
      });
      if (sequence === 2) {
        channel.primeRun({
          collaborationId: 'collaboration-direct',
          runId: 'run-direct',
          status: 'planning',
          presentation: activePresentation,
          strategy: 'direct',
          goal: { id: 'goal-direct', title: '测试', outcome: '', successCriteria: [] },
          steps: [],
          usage: {
            tokens: 0,
            costMicros: 0,
            maxTokens: 0,
            maxCostMicros: 0,
            handoffs: 0,
            replans: 0
          },
          createdAt: '2026-08-18T12:00:00Z',
          updatedAt: '2026-08-18T12:00:00Z'
        });
      }
    }

    expect(results.slice(-3)).toEqual(['第一段', '第一段第二段', '第一段第二段第三段']);

    socket.receive({
      version: 1,
      kind: 'event',
      type: 'output.delta',
      id: 'event-direct-retry',
      scope: 'collaboration',
      collaborationId: 'collaboration-direct',
      runId: 'run-direct',
      sequence: 5,
      payload: {
        stepId: 'direct',
        index: 1,
        turn: 1,
        channel: 'answer',
        delta: '重试后的新答案'
      }
    });

    expect(results.at(-1)).toBe('重试后的新答案');
  });

  it.each([false, true])(
    'restores preparation immediately even when it precedes the snapshot: %s',
    async (beforeSnapshot) => {
      const collaborationId = `preparation-${beforeSnapshot}`;
      sessionStorage.removeItem(`tlaic.collaboration-runtime.cursor.${collaborationId}`);
      vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
      const channel = new CollaborationRuntimeChannel();
      const runs: CollaborationRunView[] = [];
      const unsubscribe = channel.subscribe(collaborationId, { onRun: (run) => runs.push(run) });
      const socket = FakeWebSocket.instances[0];
      socket.open();
      await vi.waitFor(() =>
        expect(
          sentCommands(socket).some((command) => command.type === 'collaboration.subscribe')
        ).toBe(true)
      );
      acknowledge(
        socket,
        sentCommands(socket).find((command) => command.type === 'collaboration.subscribe')!
      );
      const snapshot = {
        ...activityConversation(collaborationId, 'preparing'),
        status: 'planning' as const,
        steps: []
      };
      if (!beforeSnapshot) channel.primeRun(snapshot);
      socket.receive({
        version: 1,
        kind: 'event',
        type: 'run.preparation',
        id: 'preparation-model',
        scope: 'collaboration',
        collaborationId,
        runId: snapshot.runId,
        sequence: 2,
        occurredAt: '2026-09-08T02:00:03Z',
        payload: { stage: 'model' }
      });
      if (beforeSnapshot) {
        socket.receive({
          version: 1,
          kind: 'event',
          type: 'run.snapshot',
          id: 'preparation-snapshot',
          scope: 'collaboration',
          collaborationId,
          runId: snapshot.runId,
          sequence: 3,
          payload: snapshot
        });
      }
      expect(runs.at(-1)?.preparationStages).toEqual([
        { sequence: 2, stage: 'model', createdAt: '2026-09-08T02:00:03Z' }
      ]);
      expect(runs.at(-1)?.planningOutputDeltas).toBeUndefined();
      const refreshed = channel.primeRun({ ...snapshot, status: 'failed' });
      expect(refreshed.preparationStages).toEqual(runs.at(-1)?.preparationStages);
      expect(refreshed.status).toBe('failed');
      const reconnected = new CollaborationRuntimeChannel();
      expect(reconnected.primeRun(refreshed).preparationStages).toEqual(
        refreshed.preparationStages
      );
      unsubscribe();
    }
  );

  it.each(['reasoning', 'message'] as const)(
    'applies durable planning %s immediately and preserves it across snapshots',
    async (kind) => {
      sessionStorage.removeItem('tlaic.collaboration-runtime.cursor.collaboration-reasoning');
      vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
      const channel = new CollaborationRuntimeChannel();
      const runs: CollaborationRunView[] = [];
      channel.subscribe('collaboration-reasoning', {
        onRun: (run) => runs.push(run)
      });
      const socket = FakeWebSocket.instances[0];
      socket.open();
      await vi.waitFor(() =>
        expect(
          sentCommands(socket).some((command) => command.type === 'collaboration.subscribe')
        ).toBe(true)
      );
      acknowledge(
        socket,
        sentCommands(socket).find((command) => command.type === 'collaboration.subscribe')!
      );
      socket.receive({
        version: 1,
        kind: 'event',
        type: 'run.snapshot',
        id: 'event-reasoning-1',
        scope: 'collaboration',
        collaborationId: 'collaboration-reasoning',
        runId: 'run-reasoning',
        sequence: 1,
        payload: {
          collaborationId: 'collaboration-reasoning',
          runId: 'run-reasoning',
          status: 'received',
          presentation: activePresentation,
          strategy: 'direct',
          goal: { id: 'goal-reasoning', title: '测试', outcome: '', successCriteria: [] },
          steps: [],
          usage: {
            tokens: 0,
            costMicros: 0,
            maxTokens: 0,
            maxCostMicros: 0,
            handoffs: 0,
            replans: 0
          },
          createdAt: '2026-08-18T12:00:00Z',
          updatedAt: '2026-08-18T12:00:00Z'
        }
      });
      socket.receive({
        version: 1,
        kind: 'event',
        type: 'run.planning',
        id: 'event-reasoning-2',
        scope: 'collaboration',
        collaborationId: 'collaboration-reasoning',
        runId: 'run-reasoning',
        sequence: 2,
        occurredAt: '2026-08-18T12:00:01Z',
        payload: { state: 'planning' }
      });
      expect(runs.at(-1)?.status).toBe('planning');
      const notifications = runs.length;

      for (const [sequence, delta] of [
        [3, '先分析目标，'],
        [4, '再选择执行路径。']
      ] as const) {
        socket.receive({
          version: 1,
          kind: 'event',
          type: 'output.delta',
          id: `event-reasoning-${sequence}`,
          scope: 'collaboration',
          collaborationId: 'collaboration-reasoning',
          runId: 'run-reasoning',
          sequence,
          payload: {
            stepId: 'planning',
            index: sequence - 2,
            turn: 1,
            channel: kind,
            delta
          }
        });
      }

      expect(runs).toHaveLength(notifications + 2);
      expect(
        runs
          .at(-1)
          ?.planningOutputDeltas?.map((item) => item.text)
          .join('')
      ).toBe('先分析目标，再选择执行路径。');
      expect(runs.at(-1)?.result).toBeUndefined();
      expect(runs.at(-1)?.planningOutputDeltas?.map((item) => item.kind)).toEqual([kind, kind]);

      const terminal = channel.primeRun({
        ...runs.at(-1)!,
        status: 'succeeded',
        presentation: {
          lifecycle: 'terminal',
          stage: 3,
          label: '已完成',
          detail: '本轮执行已完成',
          activity: '本轮执行已完成',
          tone: 'success',
          allowedActions: []
        }
      });
      expect(terminal.status).toBe('succeeded');
      expect(terminal.planningOutputDeltas?.map((item) => item.text).join('')).toBe(
        '先分析目标，再选择执行路径。'
      );
    }
  );

  it('applies the backend terminal snapshot embedded in a failure event', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const channel = new CollaborationRuntimeChannel();
    const runs: CollaborationRunView[] = [];
    channel.subscribe('collaboration-failed', {
      onRun: (run) => runs.push(run)
    });
    const socket = FakeWebSocket.instances[0];
    socket.open();
    await vi.waitFor(() =>
      expect(
        sentCommands(socket).some((command) => command.type === 'collaboration.subscribe')
      ).toBe(true)
    );
    acknowledge(
      socket,
      sentCommands(socket).find((command) => command.type === 'collaboration.subscribe')!
    );
    const base = {
      collaborationId: 'collaboration-failed',
      runId: 'run-failed',
      goal: { id: 'goal-failed', title: '测试失败', outcome: '', successCriteria: [] },
      strategy: 'adaptive',
      steps: [],
      usage: {
        tokens: 0,
        costMicros: 0,
        maxTokens: 0,
        maxCostMicros: 0,
        handoffs: 0,
        replans: 0
      },
      createdAt: '2026-08-19T10:00:00Z',
      updatedAt: '2026-08-19T10:00:01Z'
    };
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'run.snapshot',
      id: 'event-failed-1',
      scope: 'collaboration',
      collaborationId: 'collaboration-failed',
      runId: 'run-failed',
      sequence: 1,
      payload: { ...base, status: 'planning', presentation: activePresentation }
    });
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'run.failed',
      id: 'event-failed-2',
      scope: 'collaboration',
      collaborationId: 'collaboration-failed',
      runId: 'run-failed',
      sequence: 2,
      payload: {
        code: 'planning_failed',
        state: 'failed',
        run: {
          ...base,
          status: 'failed',
          presentation: {
            lifecycle: 'terminal',
            stage: 3,
            label: '本轮执行失败',
            detail: '执行未完成，可以重试',
            activity: '本轮执行失败',
            tone: 'failed',
            allowedActions: ['retry']
          },
          failure: {
            code: 'planning_failed',
            stage: 'planning',
            message: '无法完成本轮执行规划，请稍后重试',
            retryable: true,
            attempt: 3,
            maxAttempts: 3,
            occurredAt: '2026-08-19T10:00:01Z'
          }
        }
      }
    });

    expect(runs.at(-1)).toMatchObject({
      status: 'failed',
      presentation: { lifecycle: 'terminal', allowedActions: ['retry'] },
      failure: { code: 'planning_failed', stage: 'planning' }
    });
  });

  it('resumes a Collaboration from the cursor persisted for the current browser tab', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    sessionStorage.setItem('tlaic.collaboration-runtime.cursor.collaboration-cursor', '17');
    const channel = new CollaborationRuntimeChannel();
    channel.subscribe('collaboration-cursor', { onRun: () => undefined });
    const socket = FakeWebSocket.instances[0];
    socket.open();
    await vi.waitFor(() =>
      expect(
        sentCommands(socket).some((command) => command.type === 'collaboration.subscribe')
      ).toBe(true)
    );
    const subscribe = socket.sent
      .map((raw) => JSON.parse(raw) as { type: string; payload: { afterSequence?: number } })
      .find((command) => command.type === 'collaboration.subscribe');
    expect(subscribe?.payload.afterSequence).toBe(17);
    sessionStorage.removeItem('tlaic.collaboration-runtime.cursor.collaboration-cursor');
  });

  it('keeps REST attachments and agentLoop when a thinner snapshot arrives', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const channel = new CollaborationRuntimeChannel();
    const runs: CollaborationRunView[] = [];
    channel.primeRun({
      collaborationId: 'collaboration-side',
      runId: 'run-side',
      status: 'running',
      presentation: activePresentation,
      strategy: 'direct',
      goal: { id: 'goal-1', title: '测试', outcome: '', successCriteria: [] },
      attachments: [
        {
          id: 'att-1',
          name: 'notes.md',
          mediaType: 'text/markdown',
          sizeBytes: 12,
          contentDigest: 'sha256:abc',
          extractedCharacters: 4,
          truncated: false,
          status: 'ready',
          createdAt: '2026-08-20T04:00:00Z'
        }
      ],
      steps: [
        {
          id: 'step-1',
          role: 'synthesize',
          status: 'running',
          agentName: '智能体',
          attempt: 1,
          dependsOn: [],
          agentLoop: {
            status: 'running',
            turns: [
              {
                number: 1,
                steps: [
                  {
                    kind: 'plugin',
                    status: 'succeeded',
                    subject: 'memory',
                    operation: 'recall',
                    output: {
                      recall_id: 'recall-1',
                      blocks: [{ memory_id: 'mem-1', summary: '记住这个' }]
                    }
                  }
                ]
              }
            ]
          }
        }
      ],
      usage: {
        tokens: 0,
        costMicros: 0,
        maxTokens: 0,
        maxCostMicros: 0,
        handoffs: 0,
        replans: 0
      },
      createdAt: '2026-08-20T04:00:00Z',
      updatedAt: '2026-08-20T04:00:00Z'
    });
    channel.subscribe('collaboration-side', {
      onRun: (run) => runs.push(run)
    });
    const socket = FakeWebSocket.instances[0];
    socket.open();
    await vi.waitFor(() =>
      expect(
        sentCommands(socket).some((command) => command.type === 'collaboration.subscribe')
      ).toBe(true)
    );
    acknowledge(
      socket,
      sentCommands(socket).find((command) => command.type === 'collaboration.subscribe')!
    );
    socket.receive({
      version: 1,
      kind: 'event',
      type: 'run.snapshot',
      id: 'event-side-1',
      scope: 'collaboration',
      collaborationId: 'collaboration-side',
      runId: 'run-side',
      sequence: 1,
      occurredAt: '2026-08-20T04:00:01Z',
      payload: {
        collaborationId: 'collaboration-side',
        runId: 'run-side',
        status: 'running',
        presentation: activePresentation,
        strategy: 'direct',
        goal: { id: 'goal-1', title: '测试', outcome: '', successCriteria: [] },
        steps: [
          {
            id: 'step-1',
            role: 'synthesize',
            status: 'running',
            agentName: '智能体',
            attempt: 1,
            dependsOn: []
          }
        ],
        usage: {
          tokens: 1,
          costMicros: 0,
          maxTokens: 0,
          maxCostMicros: 0,
          handoffs: 0,
          replans: 0
        },
        createdAt: '2026-08-20T04:00:00Z',
        updatedAt: '2026-08-20T04:00:01Z'
      }
    });
    expect(runs.at(-1)?.attachments?.[0]?.id).toBe('att-1');
    expect(runs.at(-1)?.steps[0]?.agentLoop?.turns[0]?.steps[0]?.subject).toBe('memory');
  });

  it('reports a degraded connection when transport is open but Collaboration subscription is rejected', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const channel = new CollaborationRuntimeChannel();
    const states: string[] = [];
    channel.observeStatus((status) => states.push(status));
    channel.subscribe('collaboration-rejected', { onRun: () => undefined });
    const socket = FakeWebSocket.instances[0];
    socket.open();
    await vi.advanceTimersByTimeAsync(0);
    const subscribe = sentCommands(socket).find(
      (command) => command.type === 'collaboration.subscribe'
    )!;
    socket.receive({
      version: 1,
      kind: 'error',
      type: 'command.rejected',
      id: 'error-1',
      scope: 'connection',
      correlationId: subscribe.id,
      payload: { code: 'collaboration_runtime_unavailable', message: '暂不可用', retryable: true }
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(states.at(-1)).toBe('degraded');
  });

  it('retains the cursor for a malformed terminal snapshot and accepts its corrected sequence', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const channel = new CollaborationRuntimeChannel();
    const states: string[] = [];
    channel.observeStatus((status) => states.push(status));
    const runs: CollaborationRunView[] = [];
    channel.subscribe('collaboration-malformed', { onRun: (run) => runs.push(run) });
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    await vi.waitFor(() =>
      expect(
        sentCommands(socket).some((command) => command.type === 'collaboration.subscribe')
      ).toBe(true)
    );
    acknowledge(
      socket,
      sentCommands(socket).find((command) => command.type === 'collaboration.subscribe')!
    );
    await vi.waitFor(() => expect(states.at(-1)).toBe('connected'));

    socket.receive({
      version: 1,
      kind: 'event',
      type: 'run.snapshot',
      id: 'event-malformed-1',
      scope: 'collaboration',
      collaborationId: 'collaboration-malformed',
      runId: 'run-malformed',
      sequence: 1,
      occurredAt: '2026-08-21T12:00:00Z',
      payload: { nonsense: true }
    });
    expect(runs).toHaveLength(0);
    expect(states.at(-1)).toBe('degraded');
    expect(
      sessionStorage.getItem('tlaic.collaboration-runtime.cursor.collaboration-malformed')
    ).toBeNull();

    const correctedRun: CollaborationRunView = {
      collaborationId: 'collaboration-malformed',
      runId: 'run-malformed',
      status: 'partial',
      presentation: {
        ...activePresentation,
        lifecycle: 'terminal',
        stage: 3,
        label: '部分完成',
        detail: '已交付可完成的部分',
        activity: '本轮部分完成',
        tone: 'attention',
        allowedActions: ['retry']
      },
      strategy: 'direct',
      goal: { id: 'goal-1', title: '已恢复的终态运行', outcome: '', successCriteria: [] },
      steps: [
        {
          id: 'step-1',
          role: 'synthesize',
          status: 'succeeded',
          agentName: '智能体',
          attempt: 1,
          dependsOn: []
        }
      ],
      usage: {
        tokens: 0,
        costMicros: 0,
        maxTokens: 0,
        maxCostMicros: 0,
        handoffs: 0,
        replans: 0
      },
      createdAt: '2026-08-21T12:00:00Z',
      updatedAt: '2026-08-21T12:00:02Z'
    };
    channel.primeRun(correctedRun);
    expect(channel.snapshot(correctedRun.collaborationId, correctedRun.runId)?.status).toBe(
      'partial'
    );
    expect(
      sessionStorage.getItem('tlaic.collaboration-runtime.cursor.collaboration-malformed')
    ).toBeNull();

    const correctedSnapshot = {
      version: 1,
      kind: 'event',
      type: 'run.snapshot',
      id: 'event-malformed-1-corrected',
      scope: 'collaboration',
      collaborationId: 'collaboration-malformed',
      runId: 'run-malformed',
      sequence: 1,
      occurredAt: '2026-08-21T12:00:02Z',
      payload: correctedRun
    };
    socket.receive(correctedSnapshot);
    expect(runs.at(-1)?.status).toBe('partial');
    expect(runs.at(-1)?.goal.title).toBe('已恢复的终态运行');
    expect(
      sessionStorage.getItem('tlaic.collaboration-runtime.cursor.collaboration-malformed')
    ).toBe('1');

    // Reconnect starts after the corrected sequence, not after the malformed frame.
    socket.disconnect();
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2), { timeout: 5_000 });
    const recovered = FakeWebSocket.instances[1]!;
    recovered.open();
    await vi.waitFor(() => {
      const resume = recovered.sent
        .map(
          (raw) =>
            JSON.parse(raw) as {
              id: string;
              type: string;
              payload: {
                subscriptions?: Array<{ collaborationId: string; afterSequence: number }>;
              };
            }
        )
        .find((command) => command.type === 'connection.resume');
      expect(resume?.payload.subscriptions).toEqual([
        { collaborationId: 'collaboration-malformed', afterSequence: 1 }
      ]);
      acknowledge(recovered, resume!);
    });
    expect(
      sentCommands(recovered).some((command) => command.type === 'collaboration.subscribe')
    ).toBe(false);
    sessionStorage.removeItem('tlaic.collaboration-runtime.cursor.collaboration-malformed');
  });

  it('applies a valid event exactly once and advances the cursor once', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket as unknown as typeof WebSocket);
    const channel = new CollaborationRuntimeChannel();
    const runs: CollaborationRunView[] = [];
    channel.subscribe('collaboration-cursor-once', { onRun: (run) => runs.push(run) });
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    await vi.waitFor(() =>
      expect(
        sentCommands(socket).some((command) => command.type === 'collaboration.subscribe')
      ).toBe(true)
    );
    acknowledge(
      socket,
      sentCommands(socket).find((command) => command.type === 'collaboration.subscribe')!
    );

    const snapshot = {
      version: 1,
      kind: 'event',
      type: 'run.snapshot',
      id: 'event-cursor-once-1',
      scope: 'collaboration',
      collaborationId: 'collaboration-cursor-once',
      runId: 'run-cursor-once',
      sequence: 1,
      occurredAt: '2026-08-21T12:00:00Z',
      payload: {
        collaborationId: 'collaboration-cursor-once',
        runId: 'run-cursor-once',
        status: 'running',
        presentation: activePresentation,
        strategy: 'direct',
        goal: { id: 'goal-1', title: '测试', outcome: '', successCriteria: [] },
        steps: [
          {
            id: 'step-1',
            role: 'synthesize',
            status: 'running',
            agentName: '智能体',
            attempt: 1,
            dependsOn: []
          }
        ],
        usage: {
          tokens: 0,
          costMicros: 0,
          maxTokens: 0,
          maxCostMicros: 0,
          handoffs: 0,
          replans: 0
        },
        createdAt: '2026-08-21T12:00:00Z',
        updatedAt: '2026-08-21T12:00:00Z'
      }
    };
    socket.receive(snapshot);
    expect(runs).toHaveLength(1);
    socket.receive(snapshot);
    expect(runs).toHaveLength(1);
    expect(
      sessionStorage.getItem('tlaic.collaboration-runtime.cursor.collaboration-cursor-once')
    ).toBe('1');
    sessionStorage.removeItem('tlaic.collaboration-runtime.cursor.collaboration-cursor-once');
  });

  it.each(['succeeded', 'partial', 'failed', 'cancelled', 'interrupted'] as const)(
    'discards pending cards from the first %s REST snapshot while retaining receipts',
    (status) => {
      const channel = new CollaborationRuntimeChannel();
      const base = activityConversation('terminal-cold-load', 'terminal-run');
      const input = {
        type: 'input_request' as const,
        status: 'pending' as const,
        interactionId: 'old-input',
        stepId: 'host',
        agentName: 'KeeCo',
        prompt: '请选择文档名称',
        options: [],
        expectedVersion: 1,
        deadline: '2026-09-10T04:00:00Z'
      };
      const inputResults = [
        {
          interactionId: 'answered-input',
          prompt: '目标读者',
          answer: '研发同事',
          requestedAt: base.createdAt,
          completedAt: base.updatedAt
        }
      ];
      const approvalHistory: CollaborationRunView['approvalHistory'] = [
        {
          type: 'approval_request',
          interactionId: 'old-approval',
          status: 'rejected',
          scope: 'run',
          stepId: '',
          title: '创建草稿',
          description: '本地验收文档',
          details: [],
          approved: false,
          decidedBy: 'user-1',
          decidedAt: base.updatedAt
        }
      ];
      const restored = channel.primeRun({
        ...base,
        status,
        presentation: { ...activePresentation, lifecycle: 'terminal', allowedActions: [] },
        inputRequests: [input],
        inputResults,
        approvalHistory,
        approvalRequest: {
          type: 'approval_request',
          status: 'pending',
          interactionId: 'old-approval',
          title: '创建草稿',
          description: '本地验收文档',
          details: [],
          expectedVersion: 1,
          approve: { label: '允许', decisionKey: 'approve', decisionDigest: 'digest-a' },
          reject: { label: '拒绝', decisionKey: 'reject', decisionDigest: 'digest-b' }
        }
      });
      expect(restored.inputRequests).toBeUndefined();
      expect(restored.approvalRequest).toBeUndefined();
      expect(restored.inputResults).toEqual(inputResults);
      expect(restored.approvalHistory).toEqual(approvalHistory);
    }
  );

  it('never regresses a terminal run back to a non-terminal REST prime', () => {
    const channel = new CollaborationRuntimeChannel();
    const base = {
      collaborationId: 'collaboration-terminal',
      runId: 'run-terminal',
      strategy: 'direct' as const,
      goal: { id: 'goal-1', title: '测试', outcome: '', successCriteria: [] },
      steps: [
        {
          id: 'step-1',
          role: 'synthesize' as const,
          status: 'succeeded' as const,
          agentName: '智能体',
          attempt: 1,
          dependsOn: []
        }
      ],
      usage: {
        tokens: 0,
        costMicros: 0,
        maxTokens: 0,
        maxCostMicros: 0,
        handoffs: 0,
        replans: 0
      },
      createdAt: '2026-08-21T12:00:00Z'
    };
    const terminalPresentation = {
      lifecycle: 'terminal',
      stage: 3,
      label: '执行完成',
      detail: '本轮请求已完成',
      activity: '执行完成',
      tone: 'success',
      allowedActions: []
    };
    channel.primeRun({
      ...base,
      status: 'succeeded',
      presentation: terminalPresentation,
      result: { answer: '最终答案' },
      updatedAt: '2026-08-21T12:00:10Z'
    } as CollaborationRunView);
    const merged = channel.primeRun({
      ...base,
      status: 'running',
      presentation: activePresentation,
      updatedAt: '2026-08-21T12:00:04Z'
    } as CollaborationRunView);
    expect(merged.status).toBe('succeeded');
    expect(merged.presentation.lifecycle).toBe('terminal');
    expect(merged.result).toEqual({ answer: '最终答案' });
    expect(merged.approvalRequest).toBeUndefined();
  });

  it('does not resurrect a decided approval or resolved input request from an older snapshot', () => {
    const channel = new CollaborationRuntimeChannel();
    const base = {
      collaborationId: 'collaboration-approval',
      runId: 'run-approval',
      status: 'waiting_approval' as const,
      presentation: activePresentation,
      strategy: 'direct' as const,
      goal: { id: 'goal-1', title: '测试', outcome: '', successCriteria: [] },
      steps: [
        {
          id: 'step-1',
          role: 'synthesize' as const,
          status: 'running' as const,
          agentName: '智能体',
          attempt: 1,
          dependsOn: []
        }
      ],
      usage: {
        tokens: 0,
        costMicros: 0,
        maxTokens: 0,
        maxCostMicros: 0,
        handoffs: 0,
        replans: 0
      },
      createdAt: '2026-08-21T12:00:00Z'
    };
    const approvalRequest = {
      type: 'approval_request' as const,
      status: 'pending' as const,
      interactionId: 'interaction-1',
      title: '确认执行',
      description: '是否继续',
      details: [],
      expectedVersion: 1,
      approve: {
        label: '同意',
        decisionKey: 'approve',
        decisionDigest: 'digest-approve'
      },
      reject: {
        label: '拒绝',
        decisionKey: 'reject',
        decisionDigest: 'digest-reject'
      }
    };
    const inputRequests = [
      {
        type: 'input_request' as const,
        status: 'pending' as const,
        interactionId: 'interaction-2',
        stepId: 'step-1',
        agentName: '智能体',
        prompt: '请选择',
        options: ['a', 'b'],
        expectedVersion: 1,
        deadline: '2026-08-21T12:05:00Z'
      }
    ];
    channel.primeRun({
      ...base,
      updatedAt: '2026-08-21T12:00:01Z',
      approvalRequest,
      inputRequests
    } as CollaborationRunView);
    const decided = channel.primeRun({
      ...base,
      status: 'running',
      updatedAt: '2026-08-21T12:00:09Z'
    } as CollaborationRunView);
    expect(decided.approvalRequest).toBeUndefined();
    expect(decided.inputRequests).toBeUndefined();

    // A stale REST response read before the decision lands must not reopen it.
    const stale = channel.primeRun({
      ...base,
      updatedAt: '2026-08-21T12:00:02Z',
      approvalRequest,
      inputRequests
    } as CollaborationRunView);
    expect(stale.approvalRequest).toBeUndefined();
    expect(stale.inputRequests).toBeUndefined();

    // A genuinely newer snapshot may still open a fresh interaction.
    const reopened = channel.primeRun({
      ...base,
      updatedAt: '2026-08-21T12:00:20Z',
      approvalRequest: { ...approvalRequest, interactionId: 'interaction-3' }
    } as CollaborationRunView);
    expect(reopened.approvalRequest?.interactionId).toBe('interaction-3');
  });

  it.each(['waiting_approval', 'waiting_input'] as const)(
    'restores missing cards from equal-revision hydration of %s',
    (status) => {
      const channel = new CollaborationRuntimeChannel();
      const base = {
        ...activityConversation('card-hydration', 'run-hydration'),
        status,
        updatedAt: '2026-09-10T01:00:00.123456Z'
      };
      const approvalRequest: CollaborationRunView['approvalRequest'] = {
        type: 'approval_request',
        status: 'pending',
        interactionId: 'approval-1',
        title: '开始创建发布说明？',
        description: '',
        details: [],
        expectedVersion: 1,
        approve: { label: '允许', decisionKey: 'allow', decisionDigest: 'allow-digest' },
        reject: { label: '拒绝', decisionKey: 'reject', decisionDigest: 'reject-digest' }
      };
      const inputRequests: CollaborationRunView['inputRequests'] = [
        {
          type: 'input_request',
          status: 'pending',
          interactionId: 'question-1',
          stepId: 'host',
          agentName: 'KeeCo',
          prompt: '发布说明给谁看？',
          options: [],
          expectedVersion: 1,
          deadline: '2026-09-10T02:00:00Z'
        }
      ];
      channel.primeRun(base);
      const hydrated = channel.primeRun({ ...base, approvalRequest, inputRequests });
      expect(hydrated.approvalRequest?.interactionId).toBe('approval-1');
      expect(hydrated.inputRequests?.[0]?.interactionId).toBe('question-1');

      // Replaying the incomplete admission snapshot cannot erase the cards.
      const replayed = channel.primeRun(base);
      expect(replayed.approvalRequest).toEqual(approvalRequest);
      expect(replayed.inputRequests).toEqual(inputRequests);
      channel.primeRun({ ...base, status: 'running', updatedAt: '2026-09-10T01:00:01Z' });
      const stale = channel.primeRun({ ...base, approvalRequest, inputRequests });
      expect(stale.approvalRequest).toBeUndefined();
      expect(stale.inputRequests).toBeUndefined();
      expect(stale.status).toBe('running');
      expect(stale.updatedAt).toBe('2026-09-10T01:00:01Z');
      const repeated = channel.primeRun({ ...base, approvalRequest, inputRequests });
      expect(repeated.approvalRequest).toBeUndefined();
      expect(repeated.inputRequests).toBeUndefined();
    }
  );

  it('accepts a new interaction whose persisted timestamp advances within one millisecond', () => {
    const channel = new CollaborationRuntimeChannel();
    const base = activityConversation('nanosecond-card', 'nanosecond-run');
    channel.primeRun({ ...base, updatedAt: '2026-09-10T01:00:00.123100Z' });
    const next = channel.primeRun({
      ...base,
      status: 'waiting_input',
      updatedAt: '2026-09-10T01:00:00.123900Z',
      inputRequests: [
        {
          type: 'input_request',
          status: 'pending',
          interactionId: 'question-2',
          stepId: 'host',
          agentName: 'KeeCo',
          prompt: '重点变化是什么？',
          options: [],
          expectedVersion: 1,
          deadline: '2026-09-10T02:00:00Z'
        }
      ]
    });
    expect(next.inputRequests?.[0]?.interactionId).toBe('question-2');
  });

  it('keeps settled interaction receipts through sparse later rounds without crossing runs', () => {
    const channel = new CollaborationRuntimeChannel();
    const base = activityConversation('receipt-collaboration', 'receipt-run');
    const approvalHistory: NonNullable<CollaborationRunView['approvalHistory']> = [
      {
        type: 'approval_request',
        stepId: '',
        interactionId: 'approval-1',
        status: 'approved',
        approved: true,
        scope: 'run',
        decidedBy: 'owner',
        decidedAt: '2026-08-20T12:00:00Z',
        title: '创建发布说明',
        description: '',
        details: []
      }
    ];
    const inputHistory: CollaborationRunView['inputHistory'] = [
      {
        interactionId: 'question-1',
        stepId: 'host',
        agentName: 'KeeCo',
        prompt: '目标读者？',
        options: [],
        answer: '内部团队',
        answeredBy: 'owner',
        requestedAt: '2026-08-20T11:59:00Z',
        answeredAt: '2026-08-20T12:00:00Z',
        state: 'submitted'
      }
    ];
    channel.primeRun({ ...base, approvalHistory, inputHistory });
    const sparse = channel.primeRun({ ...base, updatedAt: '2026-08-20T12:00:01Z' });
    expect(sparse.approvalHistory).toEqual(approvalHistory);
    expect(sparse.inputHistory).toEqual(inputHistory);
    const next = channel.primeRun({
      ...base,
      updatedAt: '2026-08-20T12:00:02Z',
      approvalHistory: [{ ...approvalHistory[0], interactionId: 'approval-2' }],
      inputHistory: []
    });
    expect(next.approvalHistory?.map((item) => item.interactionId)).toEqual([
      'approval-1',
      'approval-2'
    ]);
    expect(next.inputHistory).toEqual(inputHistory);
    const other = channel.primeRun({
      ...base,
      runId: 'other-run',
      updatedAt: '2026-08-20T12:00:03Z'
    });
    expect(other.approvalHistory).toBeUndefined();
    expect(other.inputHistory).toBeUndefined();
  });
});

it('retains declared detail fields in snapshots and rejects unsafe detail links', () => {
  const run = activityConversation('details-collaboration', 'details-run');
  run.activities = [
    {
      scope: 'run',
      activityId: 'detail-1',
      parentActivityId: 'parent-1',
      revision: 1,
      kind: 'tool',
      status: 'succeeded',
      startedAt: run.createdAt,
      details: [{ label: '查询内容', items: [[{ label: '关键词', text: 'memory' }]] }]
    }
  ];
  expect(
    admittedRunFromAck({ run }, run.collaborationId, run.runId)?.activities?.[0]?.details
  ).toEqual(run.activities[0].details);
  run.activities[0].details![0].items[0][0].url = 'javascript:alert(1)';
  expect(admittedRunFromAck({ run }, run.collaborationId, run.runId)).toBeUndefined();
});

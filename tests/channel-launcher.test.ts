import { afterEach, describe, expect, it } from 'vitest';
import {
  AgentRunService,
  EchoModelAdapter,
  InMemoryRunStore,
  LocalTrustedTarget,
  builtinTestCapabilities
} from '@keeco/agent-runtime';
import {
  type OutboundRunCompletion,
  type RunCompletion,
  type RunLaunchRequest
} from '@keeco/channels';
import {
  CollaborationService,
  InMemoryCollaborationStore,
  type CollabScope,
  type OuterRunRecord
} from '@keeco/collaboration';
import { ChannelRunLauncher } from '../apps/api/src/channel-launcher.js';

/**
 * P19 batch 45: the channel run launcher — the legacy
 * CollaborationChannelDriver port. Assertions pin the legacy contract: the
 * drive gate (no-op on settled or already-driven runs), exactly-once
 * completion with the projected answer, the reconciler-facing Outcome
 * projection, and bounded failures (invalid request, unknown run, cross-scope
 * actor).
 */

const SCOPE: CollabScope = { tenantId: 'local', workspaceId: 'default' };

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

/** Sleep with a manual gate: each poll lands a resolver the test releases. */
function gatedSleep() {
  const gates: (() => void)[] = [];
  const sleep = () =>
    new Promise<void>((resolve) => {
      gates.push(resolve);
    });
  return {
    sleep,
    release: () => gates.shift()?.(),
    pending: () => gates.length
  };
}

async function waitFor(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function completionRecorder() {
  const calls: { outcome: { state: string; answer: string; failureCode: string } }[] = [];
  let resolveDone: (() => void) | null = null;
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });
  const completion = {
    runFinished: async (
      _request: RunLaunchRequest,
      outcome: { state: string; answer: string; failureCode: string }
    ) => {
      calls.push({ outcome });
      resolveDone?.();
    }
  } as unknown as OutboundRunCompletion & RunCompletion;
  return { completion, calls, done };
}

async function makeStack(): Promise<{
  collab: CollaborationService;
  runs: AgentRunService;
  submit: () => Promise<OuterRunRecord>;
}> {
  let idSeq = 0;
  const makeId = (prefix: string) => `${prefix}_cl${(idSeq++).toString(36).padStart(6, '0')}`;
  const runStore = new InMemoryRunStore();
  const runs = new AgentRunService({
    store: runStore,
    targets: [new LocalTrustedTarget(new EchoModelAdapter(), builtinTestCapabilities())],
    authority: 'channel-launcher-test',
    scope: SCOPE,
    workerId: 'w1',
    makeId
  });
  const collab = new CollaborationService({
    store: new InMemoryCollaborationStore(),
    runs,
    runLedger: runStore,
    scope: SCOPE,
    makeId
  });
  let turn = 0;
  const submit = async () => {
    turn += 1;
    const collaborationId = 'channel-session-launcher';
    await collab.ensureCollaboration({
      collaborationId,
      kind: 'personal',
      purpose: 'general',
      title: `turn ${turn}`,
      ownerId: 'usr_launcher'
    });
    const submitted = await collab.submitRun({
      collaborationId,
      requestKey: `req-launcher-${turn}`,
      prompt: `hello turn ${turn}`,
      principal: { subjectKind: 'user', subjectId: 'usr_launcher', source: 'channel' }
    });
    if (submitted.outcome !== 'created') throw new Error(`submit failed: ${submitted.outcome}`);
    return submitted.run;
  };
  return { collab, runs, submit };
}

function launchRequest(runId: string): RunLaunchRequest {
  return {
    actor: { tenantId: 'local', userId: 'usr_launcher' },
    collaborationId: 'channel-session-launcher',
    runId,
    provider: 'feishu',
    accountId: 'acc-launcher',
    providerConversation: 'oc_launcher'
  };
}

describe('channel run launcher (CollaborationChannelDriver port)', () => {
  it('drives an admitted run to its durable boundary and completes once with the answer', async () => {
    const { collab, runs, submit } = await makeStack();
    const gate = gatedSleep();
    const launcher = new ChannelRunLauncher({
      collaboration: collab,
      pollIntervalMs: 1,
      sleep: gate.sleep
    });
    const run = await submit();
    expect(run.status).toBe('running');
    const recorder = completionRecorder();
    await launcher.launch(launchRequest(run.id), recorder.completion);
    // Loop iteration 1: reconcile observes the still-running inner run.
    await waitFor(() => gate.pending() >= 1);
    expect(await runs.dispatchAll()).toBe(1);
    gate.release();
    await recorder.done;
    expect(recorder.calls).toHaveLength(1);
    expect(recorder.calls[0]!.outcome.state).toBe('succeeded');
    expect(recorder.calls[0]!.outcome.answer).toContain('echo:');
    expect(recorder.calls[0]!.outcome.failureCode).toBe('');
  });

  it('no-ops when the run is already terminal (provider redelivery after completion)', async () => {
    const { collab, runs, submit } = await makeStack();
    const launcher = new ChannelRunLauncher({ collaboration: collab, pollIntervalMs: 1 });
    const run = await submit();
    const recorder = completionRecorder();
    await launcher.launch(launchRequest(run.id), recorder.completion);
    await runs.dispatchAll();
    await recorder.done;
    expect(recorder.calls).toHaveLength(1);
    // Redelivery: admission launches again, but a settled run never re-drives.
    await launcher.launch(launchRequest(run.id), recorder.completion);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(recorder.calls).toHaveLength(1);
  });

  it('no-ops a duplicate in-process dispatch (legacy execution-key collision)', async () => {
    const { collab, runs, submit } = await makeStack();
    const gate = gatedSleep();
    const launcher = new ChannelRunLauncher({
      collaboration: collab,
      pollIntervalMs: 1,
      sleep: gate.sleep
    });
    const run = await submit();
    const first = completionRecorder();
    const second = completionRecorder();
    await launcher.launch(launchRequest(run.id), first.completion);
    await waitFor(() => gate.pending() >= 1);
    // Second admission while the first drive loop is parked in its poll.
    await launcher.launch(launchRequest(run.id), second.completion);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(gate.pending()).toBe(1);
    await runs.dispatchAll();
    gate.release();
    await first.done;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(first.calls).toHaveLength(1);
    expect(second.calls).toHaveLength(0);
  });

  it('settles on a waiting run with the deferred state instead of polling forever', async () => {
    const { collab, submit } = await makeStack();
    const gate = gatedSleep();
    const launcher = new ChannelRunLauncher({
      collaboration: collab,
      pollIntervalMs: 1,
      sleep: gate.sleep
    });
    const run = await submit();
    const recorder = completionRecorder();
    await launcher.launch(launchRequest(run.id), recorder.completion);
    await waitFor(() => gate.pending() >= 1);
    const asked = await collab.askInput(run.id, 'need more input');
    expect(asked.outcome).toBe('accepted');
    gate.release();
    await recorder.done;
    expect(recorder.calls).toHaveLength(1);
    expect(recorder.calls[0]!.outcome.state).toBe('waiting_input');
  });

  it('projects the durable outcome for the reconciler and fails bounded on unknown runs', async () => {
    const { collab, runs, submit } = await makeStack();
    const launcher = new ChannelRunLauncher({ collaboration: collab });
    const run = await submit();
    await launcher.launch(launchRequest(run.id), completionRecorder().completion);
    await runs.dispatchAll();
    await collab.reconcile(run.id);
    const outcome = await launcher.outcome(launchRequest(run.id));
    expect(outcome.state).toBe('succeeded');
    expect(outcome.answer).toContain('echo:');
    await expect(launcher.outcome(launchRequest('run_missing'))).rejects.toMatchObject({
      code: 'channel_unavailable'
    });
  });

  it('fails closed on invalid requests, unknown runs and cross-scope actors', async () => {
    const { collab, submit } = await makeStack();
    const launcher = new ChannelRunLauncher({ collaboration: collab });
    const run = await submit();
    await expect(
      launcher.launch({ ...launchRequest(run.id), runId: '  ' }, completionRecorder().completion)
    ).rejects.toMatchObject({ code: 'channel_invalid' });
    await expect(
      launcher.launch(launchRequest('run_missing'), completionRecorder().completion)
    ).rejects.toMatchObject({ code: 'channel_unavailable' });
    await expect(
      launcher.launch(
        { ...launchRequest(run.id), actor: { tenantId: 'other-tenant', userId: 'usr_launcher' } },
        completionRecorder().completion
      )
    ).rejects.toMatchObject({ code: 'channel_unavailable' });
  });
});

describe('channel launcher plugin ownership', () => {
  it('interrupts polling and leaves unfinished runs for durable reconciliation', async () => {
    const { collab, submit } = await makeStack();
    const run = await submit();
    const recorder = completionRecorder();
    const launcher = new ChannelRunLauncher({ collaboration: collab, pollIntervalMs: 60_000 });
    const request: RunLaunchRequest = {
      actor: { tenantId: SCOPE.tenantId, userId: 'owner' },
      collaborationId: run.collaborationId,
      runId: run.id,
      provider: 'feishu',
      accountId: 'account',
      providerConversation: 'conversation'
    };
    await launcher.launch(request, recorder.completion);
    await launcher.close();
    await expect(launcher.launch(request, recorder.completion)).rejects.toMatchObject({
      code: 'channel_unavailable'
    });
    expect(recorder.calls).toHaveLength(0);
    expect(await collab.getOuterRun(run.id)).not.toBeNull();
  });
});

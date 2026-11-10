// B08/G6: one execution authority serves two background entry points — channel
// conversation turns and scheduled automation occurrences. This joint suite
// pins their shared idempotency discipline under the US11 unified path: a
// replayed channel event converges on the SAME session input (and its one
// session-input run key), a drifted body on the same key is a conflict,
// never a re-execution, and the channel/automation key spaces stay disjoint.
// WRITTEN, NOT RUN (未运行) — executed in the unified K07/F08 verification.
import { describe, expect, it } from 'vitest';
import {
  AgentRunService,
  EchoModelAdapter,
  InMemoryRunStore,
  LocalTrustedTarget,
  builtinTestCapabilities
} from '@keeco/agent-runtime';
import { ChannelError } from '@keeco/channels';
import {
  InMemorySessionAdmission,
  InMemorySessionStore,
  SessionService,
  createMemorySessionCore,
  type SessionExecutionPort
} from '@keeco/session';
import { SessionChannelConversationStarter } from '../apps/api/src/channel-conversations.js';

const SCOPE = { tenantId: 'p13-dedup-tenant', workspaceId: 'default' };

/** Scripted execution port: records run intents keyed as the ledger would. */
class ScriptedPort implements SessionExecutionPort {
  readonly submitted: { idempotencyKey: string; inputId: string }[] = [];
  private seq = 0;

  async preflight() {
    return { ok: true as const };
  }

  async submitRun(input: { idempotencyKey: string; inputId: string }) {
    this.submitted.push({ idempotencyKey: input.idempotencyKey, inputId: input.inputId });
    this.seq += 1;
    return { outcome: 'created' as const, runId: `run-${this.seq}` };
  }

  async cancelRun() {
    return true;
  }
}

async function makeHarness(): Promise<{
  starter: SessionChannelConversationStarter;
  store: InMemorySessionStore;
  port: ScriptedPort;
  runs: AgentRunService;
  runStore: InMemoryRunStore;
}> {
  let idSeq = 0;
  const makeId = (prefix: string) => `${prefix}_p13${(idSeq++).toString(36).padStart(6, '0')}`;
  const core = createMemorySessionCore();
  const store = new InMemorySessionStore(core);
  const admission = new InMemorySessionAdmission(core);
  const port = new ScriptedPort();
  const sessions = new SessionService({ store, admission, execution: port });
  const runStore = new InMemoryRunStore();
  const runs = new AgentRunService({
    store: runStore,
    targets: [new LocalTrustedTarget(new EchoModelAdapter(), builtinTestCapabilities())],
    authority: 'p13-channel-automation-dedup',
    scope: SCOPE,
    workerId: 'w1',
    makeId
  });
  return {
    starter: new SessionChannelConversationStarter({ sessions, store, scope: SCOPE }),
    store,
    port,
    runs,
    runStore
  };
}

const CHANNEL_EVENT = {
  actor: { tenantId: SCOPE.tenantId, userId: 'usr_channel' },
  commandId: 'channel-event-dedup-1',
  requestKey: 'channel-event-dedup-1',
  sessionId: 'sess-dedup',
  triggerId: 'channel-event-dedup-1',
  message: 'hello from the dedup suite'
};

/** The principal shape NativeAutomationExecution seals into its handoff. */
const AUTOMATION_PRINCIPAL = {
  tenantId: SCOPE.tenantId,
  workspaceId: SCOPE.workspaceId,
  subject: { kind: 'user' as const, id: 'usr_owner' },
  source: 'automation' as const,
  delegatedBy: null
};

describe('joint channel/automation duplicate-event idempotency (B08/G6, unified path)', () => {
  it('a replayed channel event converges on the same input and run key — no second execution', async () => {
    const { starter, port } = await makeHarness();
    const first = await starter.startConversation(CHANNEL_EVENT);
    expect(first.created).toBe(true);
    const replay = await starter.startConversation(CHANNEL_EVENT);
    expect(replay.created).toBe(false);
    expect(replay.conversationId).toBe(first.conversationId);
    expect(replay.sessionId).toBe(CHANNEL_EVENT.sessionId);
    // Exactly one run intent behind the message, under the session-input key.
    expect(port.submitted).toHaveLength(1);
    expect(port.submitted[0]!.idempotencyKey).toBe(`session-input:${first.conversationId}`);
  });

  it('the same channel request key with a different body is a refusal, never a re-execution', async () => {
    const { starter, port } = await makeHarness();
    await starter.startConversation(CHANNEL_EVENT);
    await expect(
      starter.startConversation({ ...CHANNEL_EVENT, message: 'a different body entirely' })
    ).rejects.toThrow(ChannelError);
    expect(port.submitted).toHaveLength(1);
  });

  it('a re-claimed automation occurrence resubmits the frozen handoff: duplicate run, drift conflicts', async () => {
    const { runs, runStore } = await makeHarness();
    const submission = {
      idempotencyKey: 'automation:autrun_p13',
      prompt: 'nightly digest',
      tools: [] as string[]
    };
    const admitted = await runs.submit(submission, {
      principal: AUTOMATION_PRINCIPAL,
      approvalMode: 'on_demand'
    });
    expect(admitted.outcome).toBe('created');
    // A lost acknowledgment replays the exact frozen submission+principal:
    // the idempotency digest matches, so the SAME run comes back.
    const replay = await runs.submit(submission, {
      principal: AUTOMATION_PRINCIPAL,
      approvalMode: 'on_demand'
    });
    expect(replay.outcome).toBe('duplicate');
    expect(replay.outcome === 'duplicate' && replay.run.id).toBe(
      admitted.outcome === 'created' && admitted.run.id
    );
    // Digest drift under the same occurrence key refuses: model/tool effects
    // are never redone under a changed body.
    const drift = await runs.submit(
      { ...submission, prompt: 'tampered occurrence body' },
      { principal: AUTOMATION_PRINCIPAL, approvalMode: 'on_demand' }
    );
    expect(drift.outcome).toBe('conflict');
    expect(await runStore.listRuns(SCOPE, { limit: 10 })).toHaveLength(1);
  });

  it('channel and automation idempotency key spaces stay disjoint in one shared authority', async () => {
    const { starter, port, runs, runStore } = await makeHarness();
    await starter.startConversation(CHANNEL_EVENT);
    await runs.submit(
      { idempotencyKey: 'automation:autrun_joint', prompt: 'joint ledger', tools: [] },
      { principal: AUTOMATION_PRINCIPAL, approvalMode: 'on_demand' }
    );
    // Channel conversation runs live under the session-input namespace;
    // automation occurrences keep their own — US11 item 1's independent
    // dedup namespaces over one execution authority.
    const channelKeys = port.submitted.map((s) => s.idempotencyKey);
    expect(channelKeys).toHaveLength(1);
    expect(channelKeys[0]!.startsWith('session-input:')).toBe(true);
    const automationKeys = (await runStore.listRuns(SCOPE, { limit: 10 })).map(
      (run) => run.idempotencyKey
    );
    expect(automationKeys).toEqual(['automation:autrun_joint']);
    expect(channelKeys.some((key) => automationKeys.includes(key))).toBe(false);
  });
});

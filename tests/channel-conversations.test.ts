import { afterEach, describe, expect, it } from 'vitest';
import {
  AgentRunService,
  EchoModelAdapter,
  InMemoryRunStore,
  LocalTrustedTarget,
  builtinTestCapabilities
} from '@keeco/agent-runtime';
import { ChannelError } from '@keeco/channels';
import {
  CollaborationService,
  InMemoryCollaborationStore,
  type CollabScope
} from '@keeco/collaboration';
import {
  ChannelConversationStarter,
  collaborationTitleFromMessage
} from '../apps/api/src/channel-conversations.js';

/**
 * P19 batch 43: the channel conversation starter bridge (P12) — the legacy
 * messaging orchestration adapter ported over the migrated
 * CollaborationService. Assertions pin the fidelity notes: validation bounds,
 * the legacy title port, find-or-create by channel session id, command-replay
 * dedup (created=false, same run), digest conflict on the same request key,
 * and the single-scope cross-tenant refusal.
 */

const SCOPE: CollabScope = { tenantId: 'local', workspaceId: 'default' };

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function makeStarter(scope: CollabScope = SCOPE): Promise<{
  starter: ChannelConversationStarter;
  collab: CollaborationService;
}> {
  let idSeq = 0;
  const makeId = (prefix: string) => `${prefix}_cc${(idSeq++).toString(36).padStart(6, '0')}`;
  const runStore = new InMemoryRunStore();
  const runs = new AgentRunService({
    store: runStore,
    targets: [new LocalTrustedTarget(new EchoModelAdapter(), builtinTestCapabilities())],
    authority: 'channel-conversations-test',
    scope,
    workerId: 'w1',
    makeId
  });
  const collab = new CollaborationService({
    store: new InMemoryCollaborationStore(),
    runs,
    runLedger: runStore,
    scope,
    makeId
  });
  return { starter: new ChannelConversationStarter({ collaboration: collab, scope }), collab };
}

const BASE_REQUEST = {
  actor: { tenantId: 'local', userId: 'usr_test' },
  commandId: 'channel-event-telegram-acc-1',
  requestKey: 'channel-event-telegram-acc-1',
  sessionId: 'channel-session-telegram',
  triggerId: 'channel-event-telegram-acc-1',
  message: 'hello from the channel bridge'
};

describe('channel conversation starter bridge (P12)', () => {
  it('ports the legacy title derivation', () => {
    expect(collaborationTitleFromMessage('  hello\n world \u0007  ')).toBe('hello world');
    expect(collaborationTitleFromMessage('   ')).toBe('New collaboration');
    const long = 'x'.repeat(200);
    const title = collaborationTitleFromMessage(long);
    expect([...title].length).toBe(60);
    expect(title.endsWith('…')).toBe(true);
  });

  it('admits into a real conversation: session is the collaboration, run is the conversation', async () => {
    const { starter, collab } = await makeStarter();
    const admission = await starter.startConversation({ ...BASE_REQUEST });
    expect(admission.created).toBe(true);
    expect(admission.sessionId).toBe(BASE_REQUEST.sessionId);
    expect(admission.conversationId.length).toBeGreaterThan(0);
    const record = await collab.getCollaboration(BASE_REQUEST.sessionId);
    expect(record).toMatchObject({
      id: BASE_REQUEST.sessionId,
      tenantId: 'local',
      kind: 'personal',
      purpose: 'general',
      title: 'hello from the channel bridge'
    });
  });

  it('replays exactly: same run, created=false; later turns keep the session', async () => {
    const { starter } = await makeStarter();
    const first = await starter.startConversation({ ...BASE_REQUEST });
    const replay = await starter.startConversation({ ...BASE_REQUEST });
    expect(replay.created).toBe(false);
    expect(replay.conversationId).toBe(first.conversationId);
    // A different message (new command id) on the same session creates a new run.
    const turn = await starter.startConversation({
      ...BASE_REQUEST,
      commandId: 'channel-event-telegram-acc-2',
      requestKey: 'channel-event-telegram-acc-2',
      triggerId: 'channel-event-telegram-acc-2',
      message: 'second turn'
    });
    expect(turn.created).toBe(true);
    expect(turn.sessionId).toBe(first.sessionId);
    expect(turn.conversationId).not.toBe(first.conversationId);
  });

  it('fails closed on a digest conflict for the same request key', async () => {
    const { starter } = await makeStarter();
    await starter.startConversation({ ...BASE_REQUEST });
    await expect(
      starter.startConversation({ ...BASE_REQUEST, message: 'a different payload' })
    ).rejects.toBeInstanceOf(ChannelError);
  });

  it('enforces the legacy validation bounds', async () => {
    const { starter } = await makeStarter();
    await expect(
      starter.startConversation({ ...BASE_REQUEST, message: '   ' })
    ).rejects.toMatchObject({ code: 'channel_invalid' });
    await expect(
      starter.startConversation({ ...BASE_REQUEST, commandId: 'x'.repeat(257) })
    ).rejects.toMatchObject({ code: 'channel_invalid' });
    await expect(
      starter.startConversation({ ...BASE_REQUEST, sessionId: 'x'.repeat(65) })
    ).rejects.toMatchObject({ code: 'channel_invalid' });
    await expect(
      starter.startConversation({ ...BASE_REQUEST, message: 'x'.repeat(65537) })
    ).rejects.toMatchObject({ code: 'channel_invalid' });
  });

  it('refuses a cross-tenant actor instead of laundering through the scoped service', async () => {
    const { starter } = await makeStarter();
    await expect(
      starter.startConversation({
        ...BASE_REQUEST,
        actor: { tenantId: 'other-tenant', userId: 'usr_test' }
      })
    ).rejects.toMatchObject({ code: 'channel_unavailable' });
  });
});

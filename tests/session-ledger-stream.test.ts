import { expect, it, vi } from 'vitest';
import {
  AgentRunService,
  InMemoryRunStore,
  LocalTrustedTarget,
  ProviderHttpError,
  type SessionModelDelta
} from '@keeco/agent-runtime';
import {
  createMemorySessionCore,
  InMemorySessionStore,
  InMemorySessionAdmission,
  SessionService,
  SessionItemProjection
} from '@keeco/session';
import {
  projectLegacySessionModelMessage,
  SessionAdvance,
  readLegacySessionModelMessage
} from '@keeco/execution-plane';

it('preserves actual streamed text and reasoning when a Session dispatch is canceled', async () => {
  const ledger = new InMemoryRunStore();
  vi.spyOn(ledger, 'revalidateSessionRun').mockResolvedValue({ ok: true });
  const frames: SessionModelDelta[] = [];
  const service = new AgentRunService({
    store: ledger,
    authority: 'test',
    scope: { tenantId: 'tenant', workspaceId: 'workspace' },
    onSessionModelDelta: async (frame) => {
      frames.push(frame);
    },
    targets: [
      new LocalTrustedTarget(
        {
          id: 'cancel-stream',
          generate: async (request) => {
            request.onDelta?.({ reasoning: '实际推理片段' });
            request.onDelta?.({ text: '收到的正文，' });
            request.onDelta?.({ text: '尚未完成' });
            await new Promise<void>((resolve) => {
              if (request.signal?.aborted) resolve();
              else request.signal?.addEventListener('abort', () => resolve(), { once: true });
            });
            throw new ProviderHttpError('provider_cancelled', 0, 'canceled');
          }
        },
        []
      )
    ]
  });
  const submitted = await service.submit(
    { idempotencyKey: 'cancel-stream', prompt: 'test', tools: [] },
    {
      principal: null,
      sessionContext: {
        sessionId: 'session',
        sourceInputSeq: 1,
        policyRevision: 1,
        digest: 'test',
        sections: []
      }
    }
  );
  if (submitted.outcome !== 'created') throw new Error('not created');
  const dispatched = service.dispatchAll();
  try {
    await vi.waitFor(() => expect(frames.some((frame) => frame.contentKind === 'text')).toBe(true));
  } finally {
    await service.cancel(submitted.run.id);
  }
  await dispatched;
  const calls = await ledger.listCalls(submitted.run.id);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    status: 'canceled',
    result: {
      content: '收到的正文，尚未完成',
      reasoning: '实际推理片段',
      toolCalls: [],
      partial: true
    }
  });
  expect(readLegacySessionModelMessage(calls[0]!)).toMatchObject({
    text: '收到的正文，尚未完成',
    reasoning: '实际推理片段',
    status: 'cancelled'
  });
  expect((await ledger.getRun(submitted.run.id))?.status).toBe('canceled');
  await service.quiesce();
});

it.each(['provider reasoning', '思'.repeat(9000)])(
  'streams bounded Session content before settlement and projects its exact final identity',
  async (reasoning) => {
    const ledger = new InMemoryRunStore();
    vi.spyOn(ledger, 'revalidateSessionRun').mockResolvedValue({ ok: true });
    const frames: SessionModelDelta[] = [];
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const service = new AgentRunService({
      store: ledger,
      authority: 'test',
      scope: { tenantId: 'tenant', workspaceId: 'workspace' },
      onSessionModelDelta: async (frame) => {
        frames.push(frame);
      },
      targets: [
        new LocalTrustedTarget(
          {
            id: 'streaming-model',
            generate: async (request) => {
              expect(request.stream).toBe(true);
              request.onDelta?.({ reasoning });
              request.onDelta?.({ text: '第一段' });
              await gate;
              request.onDelta?.({ text: '，第二段' });
              return { content: '第一段，第二段', reasoning, toolCalls: [] };
            }
          },
          []
        )
      ]
    });
    const submitted = await service.submit(
      { idempotencyKey: 'session-stream', prompt: 'test', tools: [] },
      {
        principal: null,
        sessionContext: {
          sessionId: 'session',
          sourceInputSeq: 1,
          policyRevision: 1,
          digest: 'test',
          sections: []
        }
      }
    );
    if (submitted.outcome !== 'created') throw new Error('not created');
    const core = createMemorySessionCore();
    const store = new InMemorySessionStore(core);
    const scope = { tenantId: 'tenant' };
    await store.createSession({
      ...scope,
      sessionId: 'session',
      workspaceId: 'workspace',
      ownerType: 'human',
      ownerId: 'owner',
      title: '',
      now: new Date()
    });
    await store.setMainRun(scope, 'session', submitted.run.id);
    const admission = new InMemorySessionAdmission(core);
    const submitRun = vi.fn(async () => ({ outcome: 'refused' as const, reason: 'not needed' }));
    const sessionService = new SessionService({
      store,
      admission,
      execution: { preflight: async () => ({ ok: true }), submitRun, cancelRun: async () => true }
    });
    const advance = new SessionAdvance({
      store,
      admission,
      service: sessionService,
      runs: {
        getRun: async () => {
          const actual = (await ledger.getRun(submitted.run.id))!;
          return {
            runId: actual.id,
            runRole: 'root',
            status: actual.status,
            executionKind: null,
            calls: await ledger.listCalls(actual.id),
            output: actual.output,
            failure: actual.failure
          };
        }
      }
    });
    const dispatched = service.dispatchAll();
    try {
      const reasoningChunks = Math.ceil(reasoning.length / 8192);
      await vi.waitFor(() => expect(frames).toHaveLength(reasoningChunks + 1));
      expect(
        frames
          .filter((frame) => frame.contentKind === 'reasoning')
          .map((frame) => frame.delta)
          .join('')
      ).toBe(reasoning);
      expect(frames.every((frame) => frame.delta.length <= 8192)).toBe(true);
      expect(frames[reasoningChunks]).toMatchObject({
        sessionId: 'session',
        runId: submitted.run.id,
        chunkIndex: reasoningChunks,
        contentKind: 'text',
        delta: '第一段'
      });
      expect((await ledger.getRun(submitted.run.id))?.status).not.toBe('succeeded');
      await advance.refreshActivity(scope, 'session');
      await new SessionItemProjection({ store }).advance(scope, 'session');
      expect((await store.listItems(scope, 'session'))[0]?.payload).toMatchObject({
        status: 'dispatched'
      });
      expect(submitRun).not.toHaveBeenCalled();
    } finally {
      finish();
    }
    await dispatched;
    expect(
      frames.filter((frame) => frame.contentKind === 'text').map((frame) => frame.delta)
    ).toEqual(['第一段', '，第二段']);
    expect(frames.map((frame) => frame.chunkIndex)).toEqual(frames.map((_, index) => index));
    const call = (await ledger.listCalls(submitted.run.id))[0]!;
    expect(frames.every((frame) => frame.callId === call.id)).toBe(true);
    expect(readLegacySessionModelMessage(call)?.text).toBe('第一段，第二段');
    expect(readLegacySessionModelMessage(call)?.reasoning).toBe(reasoning);
    const run = { runId: submitted.run.id, runRole: 'root', sourceInputSeq: 1 };
    await projectLegacySessionModelMessage(store, scope, 'session', run, call);
    await projectLegacySessionModelMessage(store, scope, 'session', run, call);
    await new SessionItemProjection({ store }).advance(scope, 'session');
    const items = await store.listItems(scope, 'session');
    expect(items.filter((item) => item.kind === 'agent_message')).toHaveLength(1);
    expect(items.find((item) => item.kind === 'agent_message')?.itemId).toBe(
      `message:${submitted.run.id}:${call.id}`
    );
    expect(JSON.stringify(items)).not.toContain('第一段');
    await service.quiesce();
  }
);

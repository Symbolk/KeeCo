import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { configSchema } from '@keeco/config';
import { buildApp } from '../apps/api/src/app.js';

const config = () => configSchema.parse({ logging: { level: 'silent' } });
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function app(): Promise<FastifyInstance> {
  const built = await buildApp(config());
  cleanup.push(() => built.app.close());
  return built.app;
}

interface OuterRunBody {
  outcome: string;
  run: {
    runId: string;
    status: string;
    attemptCount: number;
    innerRunId: string | null;
    branches: { agentId: string; innerRunId: string | null; status: string }[] | null;
    failure: { code: string; message: string } | null;
  };
}

/**
 * Submission is a durable accept (R09): execution and outer convergence run
 * on the background pump, so tests poll the run view until a terminal state.
 */
async function waitForOuterRun(
  server: FastifyInstance,
  collaborationId: string,
  runId: string,
  timeoutMs = 5_000
): Promise<OuterRunBody['run']> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const fetched = await server.inject({
      url: `/api/v1/collaborations/${collaborationId}/runs/${runId}`
    });
    const { run } = fetched.json() as OuterRunBody;
    if (run.status === 'succeeded' || run.status === 'failed' || run.status === 'canceled')
      return run;
    if (Date.now() > deadline)
      throw new Error(`outer run ${runId} did not settle in time (status ${run.status})`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('collaboration API', () => {
  it('creates a collaboration and lists it with keyset paging', async () => {
    const server = await app();
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      payload: { kind: 'group', purpose: 'general', title: 'api suite', ownerId: 'user-1' }
    });
    expect(created.statusCode).toBe(201);
    const { collaboration } = created.json() as { collaboration: { collaborationId: string } };
    expect(collaboration.collaborationId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);

    const listed = await server.inject({ url: '/api/v1/collaborations' });
    expect(listed.statusCode).toBe(200);
    expect((listed.json() as { collaborations: unknown[] }).collaborations).toHaveLength(1);

    const missing = await server.inject({ url: '/api/v1/collaborations/colb_missing00' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('COLLABORATION_NOT_FOUND');
    const invalid = await server.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      payload: { kind: 'guild', purpose: 'general', title: '', ownerId: '' }
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error.code).toBe('INVALID_COLLABORATION');
  });

  it('admits participants with invite notices and agent-side rules', async () => {
    const server = await app();
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      payload: { kind: 'task', purpose: 'automation', title: 'participants', ownerId: 'user-1' }
    });
    const { collaborationId } = (created.json() as { collaboration: { collaborationId: string } })
      .collaboration;

    const invited = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/participants`,
      payload: {
        principalType: 'agent',
        principalId: 'agent-7',
        role: 'contributor',
        scope: 'task',
        actorType: 'human',
        actorId: 'user-1'
      }
    });
    expect(invited.statusCode).toBe(201);
    expect((invited.json() as { participant: { status: string } }).participant.status).toBe(
      'invited'
    );

    const messages = await server.inject({
      url: `/api/v1/collaborations/${collaborationId}/messages`
    });
    expect(
      (messages.json() as { messages: { type: string }[] }).messages.some(
        (message) => message.type === 'system_notice'
      )
    ).toBe(true);

    const refused = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/participants`,
      payload: {
        principalType: 'human',
        principalId: 'user-9',
        role: 'contributor',
        scope: 'task',
        actorType: 'agent',
        actorId: 'agent-7'
      }
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe('PARTICIPANT_REJECTED');
    expect(refused.json().error.message).toContain('agent-can-only-add-agent');
  });

  it('sequences messages per thread and withdraws on request', async () => {
    const server = await app();
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      payload: { kind: 'personal', purpose: 'general', title: 'messages', ownerId: 'user-1' }
    });
    const { collaborationId } = (created.json() as { collaboration: { collaborationId: string } })
      .collaboration;

    const first = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/messages`,
      payload: { type: 'text', authorType: 'human', authorId: 'user-1', content: 'first' }
    });
    expect(first.statusCode).toBe(201);
    expect((first.json() as { message: { seq: number } }).message.seq).toBe(1);

    const sideThread = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/messages`,
      payload: {
        threadId: 'thread-b',
        type: 'question',
        authorType: 'agent',
        authorId: 'agent-7',
        content: 'side question'
      }
    });
    expect((sideThread.json() as { message: { seq: number } }).message.seq).toBe(1);

    const empty = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/messages`,
      payload: { type: 'text', authorType: 'human', authorId: 'user-1', content: '' }
    });
    expect(empty.statusCode).toBe(400);

    const listed = await server.inject({
      url: `/api/v1/collaborations/${collaborationId}/messages?afterSeq=0`
    });
    const { messages } = listed.json() as { messages: { messageId: string; threadId: string }[] };
    const main = messages.find((message) => message.threadId === ':main')!;
    const withdrawn = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/messages/${main.messageId}/withdraw`
    });
    expect(withdrawn.statusCode).toBe(200);
    expect(
      (withdrawn.json() as { message: { withdrawnAt: string } }).message.withdrawnAt
    ).toBeTruthy();
  });

  it('drives an outer run to success with the event log in order', async () => {
    const server = await app();
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      payload: { kind: 'group', purpose: 'general', title: 'runs', ownerId: 'user-1' }
    });
    const { collaborationId } = (created.json() as { collaboration: { collaborationId: string } })
      .collaboration;

    const submitted = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/runs`,
      payload: { requestKey: 'api-collab-0001', prompt: 'hello collaboration' }
    });
    expect(submitted.statusCode).toBe(202);
    const body = submitted.json() as OuterRunBody;
    expect(body.outcome).toBe('created');
    // Durable accept (R09): the pump converges the outer run in the
    // background; poll the run view for the terminal state.
    const settled = await waitForOuterRun(server, collaborationId, body.run.runId);
    expect(settled.status).toBe('succeeded');
    expect(settled.attemptCount).toBe(1);

    const replay = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/runs`,
      payload: { requestKey: 'api-collab-0001', prompt: 'hello collaboration' }
    });
    expect(replay.statusCode).toBe(200);
    expect((replay.json() as OuterRunBody).outcome).toBe('duplicate');

    const conflict = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/runs`,
      payload: { requestKey: 'api-collab-0001', prompt: 'different prompt' }
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe('IDEMPOTENCY_CONFLICT');

    const events = await server.inject({
      url: `/api/v1/collaborations/${collaborationId}/events`
    });
    const page = events.json() as { events: { type: string }[]; cursor: number; head: number };
    expect(page.events.map((event) => event.type)).toEqual([
      'collaboration.created',
      'participant.added',
      'run.received',
      'run.planning',
      'run.queued',
      'run.started',
      'output.delta',
      'run.succeeded'
    ]);
    expect(page.head).toBe(page.events.length);
  });

  it('fans out multi-agent runs with branch visibility and agent validation', async () => {
    const server = await app();
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      payload: { kind: 'group', purpose: 'general', title: 'multi-agent', ownerId: 'user-1' }
    });
    const { collaborationId } = (created.json() as { collaboration: { collaborationId: string } })
      .collaboration;

    const submitted = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/runs`,
      payload: {
        requestKey: 'api-multi-0001',
        prompt: 'parallel answer',
        agents: ['agent-a', 'agent-b', 'agent-c']
      }
    });
    expect(submitted.statusCode).toBe(202);
    const body = submitted.json() as OuterRunBody;
    expect(body.outcome).toBe('created');
    // The echo model settles on the background pump; poll for convergence.
    const settled = await waitForOuterRun(server, collaborationId, body.run.runId);
    expect(settled.status).toBe('succeeded');
    expect(settled.branches?.map((branch) => branch.agentId)).toEqual([
      'agent-a',
      'agent-b',
      'agent-c'
    ]);
    expect(settled.branches?.every((branch) => branch.status === 'succeeded')).toBe(true);
    expect(new Set(settled.branches?.map((branch) => branch.innerRunId)).size).toBe(3);

    const viewed = await server.inject({
      url: `/api/v1/collaborations/${collaborationId}/runs/${body.run.runId}`
    });
    expect(viewed.statusCode).toBe(200);
    expect((viewed.json() as OuterRunBody).run.branches).toHaveLength(3);

    // Single-branch submissions keep the branches field absent (null).
    const single = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/runs`,
      payload: { requestKey: 'api-single-0001', prompt: 'solo answer' }
    });
    expect(single.statusCode).toBe(202);
    expect((single.json() as OuterRunBody).run.branches).toBeNull();

    // Explicitly selecting one published Agent is distinct from free execution.
    const selected = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/runs`,
      payload: { requestKey: 'api-selected-0001', prompt: 'selected answer', agents: ['agent-a'] }
    });
    expect(selected.statusCode).toBe(202);
    expect((selected.json() as OuterRunBody).run.branches?.map((branch) => branch.agentId)).toEqual(
      ['agent-a']
    );

    // The current contract accepts 1–8 unique ids, but never an empty list.
    const forgedPlan = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/runs`,
      payload: {
        requestKey: 'public-forged-plan',
        prompt: 'do not execute',
        planRef: { planId: 'forged', planRevision: 1 }
      }
    });
    expect(forgedPlan.statusCode).toBe(400);
    expect(forgedPlan.json().error.code).toBe('INVALID_SUBMISSION');
    for (const agents of [[], ['agent-a', 'agent-a'], Array<string>(9).fill('agent')]) {
      const invalid = await server.inject({
        method: 'POST',
        url: `/api/v1/collaborations/${collaborationId}/runs`,
        payload: { requestKey: 'api-multi-bad01', prompt: 'invalid agents', agents }
      });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json().error.code).toBe('INVALID_SUBMISSION');
    }
  });

  it('serves command and input protocol rejections over HTTP', async () => {
    const server = await app();
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      payload: { kind: 'group', purpose: 'general', title: 'input', ownerId: 'user-1' }
    });
    const { collaborationId } = (created.json() as { collaboration: { collaborationId: string } })
      .collaboration;
    const submitted = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/runs`,
      payload: { requestKey: 'api-input-0001', prompt: 'need details' }
    });
    // The echo model finishes on the background pump; the wire-visible
    // behaviour here is the rejection matrix on a settled run, so poll for
    // convergence first. The waiting-input happy path is covered by the
    // service contract suite.
    const accepted = (submitted.json() as OuterRunBody).run;
    const runId = accepted.runId;
    await waitForOuterRun(server, collaborationId, runId);

    const refused = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/runs/${runId}/ask`,
      payload: { question: 'which database?' }
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe('ASK_REJECTED');

    const cancelled = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/runs/${runId}/command`,
      payload: { command: 'cancel' }
    });
    expect(cancelled.statusCode).toBe(409);
    expect(cancelled.json().error.code).toBe('COMMAND_REJECTED');
    expect(cancelled.json().error.message).toContain('run-terminal');

    const listed = await server.inject({
      url: `/api/v1/collaborations/${collaborationId}/runs`
    });
    const { runs } = listed.json() as { runs: OuterRunBody['run'][] };
    expect(runs).toHaveLength(1);
    expect(runs[0]!.runId).toBe(runId);
  });

  it('streams the event log live over SSE with resumable ids', async () => {
    const server = await app();
    const missing = await server.inject({
      url: '/api/v1/collaborations/colb_missing00/events/stream'
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('COLLABORATION_NOT_FOUND');

    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      payload: { kind: 'group', purpose: 'general', title: 'stream', ownerId: 'user-1' }
    });
    const { collaborationId } = (created.json() as { collaboration: { collaborationId: string } })
      .collaboration;

    const address = await server.listen({ port: 0, host: '127.0.0.1' });
    const controller = new AbortController();
    const response = await fetch(
      `${address}/api/v1/collaborations/${collaborationId}/events/stream`,
      { signal: controller.signal }
    );
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const readFrame = async (): Promise<string> => {
      for (;;) {
        const frameEnd = buffer.indexOf('\n\n');
        if (frameEnd >= 0) {
          const frame = buffer.slice(0, frameEnd);
          buffer = buffer.slice(frameEnd + 2);
          return frame;
        }
        const chunk = await reader.read();
        if (chunk.done) throw new Error('stream ended unexpectedly');
        buffer += decoder.decode(chunk.value, { stream: true });
      }
    };

    // Backlog first: creation replays from seq 0 as ordinary frames.
    const first = await readFrame();
    expect(first).toContain('event: collaboration-event');
    expect(first).toContain('id: 1');
    expect(first).toContain('collaboration.created');
    expect(await readFrame()).toContain('id: 2');

    // Live tail: a message posted over HTTP arrives without polling.
    const posted = await server.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${collaborationId}/messages`,
      payload: { type: 'text', authorType: 'human', authorId: 'user-1', content: 'live tail' }
    });
    expect(posted.statusCode).toBe(201);
    const third = await readFrame();
    expect(third).toContain('id: 3');
    expect(third).toContain('message.posted');

    await controller.abort();
  });
});

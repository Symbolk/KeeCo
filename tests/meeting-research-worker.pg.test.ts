import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { PgRunStore } from '@keeco/agent-runtime';
import { PgSessionStore } from '@keeco/plugins/builtin/sessions';
import { createPgMeetingStore } from '@keeco/plugins/builtin/meeting';
import { accountWorld, accountCookie } from './helpers/account-world.js';
import { sendMeetingModelReply } from '../scripts/acceptance/meeting-model.mjs';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

it.skipIf(!existsSync('.local/test-database.yaml'))(
  'recovers saved meeting research and reads evidence in an independent worker with API offline',
  async () => {
    const observed: string[] = [];
    const model = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const tool = (name: string) =>
        body.tools?.find(
          (entry: { function: { name: string } }) =>
            entry.function.name === name.replaceAll('.', '_')
        )?.function.name;
      const messages = (body.messages ?? []).filter(
        (item: { role: string }) => item.role === 'tool'
      );
      const seen = JSON.stringify(messages);
      const pages = messages.map((item: { content: string }) => {
        try {
          const data = JSON.parse(item.content);
          return data.value ?? data;
        } catch {
          return {};
        }
      });
      const hasQuestions = pages.some((page: { section?: string }) => page.section === 'questions');
      const hasTranscript = pages.some(
        (page: { section?: string }) => page.section === 'transcript'
      );
      observed.push(seen);
      const operation = !tool('session.meeting.read')
        ? 'agent.capabilities'
        : !hasQuestions
          ? 'session.meeting.read'
          : !hasTranscript
            ? 'session.meeting.read'
            : null;
      const args =
        operation === 'agent.capabilities'
          ? { names: ['session.meeting.read'] }
          : !hasQuestions
            ? { section: 'questions', revision: 1 }
            : { section: 'transcript', through: 1 };
      sendMeetingModelReply(
        res,
        body,
        operation
          ? {
              tool_calls: [
                {
                  id: `fixture-call-${messages.length}`,
                  type: 'function',
                  function: { name: tool(operation), arguments: JSON.stringify(args) }
                }
              ]
            }
          : { content: '知伴 · 会后思考：当前原文没有支持价格假设的数据，需要进一步核对流失反馈。' }
      );
    });
    await new Promise<void>((done) => model.listen(0, '127.0.0.1', done));
    cleanup.push(async () => {
      model.closeAllConnections();
      await new Promise<void>((done) => model.close(() => done()));
    });
    const world = await accountWorld(cleanup, 'meeting_worker', {
      secrets: { masterKey: randomBytes(32).toString('base64') },
      runtime: { authority: 'isolated-meeting-api', leaseTtlMs: 2000 }
    });
    const registration = await world.app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'meeting-worker@example.test', password: 'Isolated-meeting-worker-123' }
    });
    expect(registration.statusCode, registration.body).toBe(201);
    const headers = {
      cookie: accountCookie(registration),
      origin: 'http://localhost',
      host: 'localhost'
    };
    const post = (url: string, payload: object) =>
      world.app.inject({ method: 'POST', url, headers, payload });
    const me = (await world.app.inject({ url: '/api/v1/me', headers })).json();
    const provider = await post('/api/v1/model-providers?scope=own', {
      providerKey: 'meeting-worker-fixture',
      name: '验收模型',
      baseUrl: `http://127.0.0.1:${(model.address() as { port: number }).port}/v1`,
      apiKey: 'isolated'
    });
    expect(provider.statusCode, provider.body).toBe(201);
    const selected = await post('/api/v1/models?scope=own', {
      providerId: provider.json().data.id,
      modelId: 'meeting-worker-fixture',
      name: '验收模型',
      upstreamModelId: 'fixture',
      protocol: 'openai.chat'
    });
    expect(selected.statusCode, selected.body).toBe(201);
    const capabilities = (
      await world.app.inject({ url: '/api/v1/account/capability-authorizations', headers })
    ).json().capabilities;
    const grant = await post('/api/v1/account/capability-settings/batch', {
      enabled: true,
      items: capabilities
        .filter((item: { id: string }) =>
          ['agent.capabilities', 'session.meeting.read'].includes(item.id)
        )
        .map((item: { id: string; settingsRevision: number; definitionDigest: string }) => ({
          capability: item.id,
          revision: item.settingsRevision,
          definitionDigest: item.definitionDigest
        }))
    });
    expect(grant.statusCode, grant.body).toBe(200);
    const sessionId = newEntityId();
    await new PgSessionStore(world.pool).createSession({
      sessionId,
      tenantId: me.tenantId,
      workspaceId: world.config.runtime.workspaceId,
      ownerType: 'human',
      ownerId: me.id,
      title: '隔离后台会议跟进',
      now: new Date()
    });
    const path = `/api/v1/sessions/${sessionId}/meeting`;
    for (const payload of [
      { action: 'start' },
      { action: 'append', position: 1, elapsedMs: 1, text: '价格是否造成流失，当前没有数据。' },
      { action: 'research', enabled: true, modelId: selected.json().data.id },
      { action: 'state', status: 'ended', durationMs: 1 }
    ])
      expect((await post(path, payload)).statusCode).toBe(200);
    await world.app.close();
    // Simulate a final revision committed just before process loss; there is no
    // follow-up token/input yet. Only the independent worker can prepare/admit it.
    const store = createPgMeetingStore(world.pool);
    await store.coordinate(sessionId, async (tx) => {
      const row = (await tx.read(sessionId))!;
      await tx.save(row.accountId, {
        ...row.meeting,
        revision: 1,
        processedThrough: 1,
        finalized: true,
        digest: {
          notes: [],
          overview: [],
          decisions: [],
          actions: [],
          questions: [{ text: '流失原因需要查证', sources: [1] }]
        }
      });
    });
    const configPath = join(world.directory, 'worker.json');
    await writeFile(
      configPath,
      JSON.stringify({
        ...world.config,
        artifacts: null,
        runtime: {
          ...world.config.runtime,
          authority: 'isolated-meeting-worker',
          workerId: 'isolated-meeting-worker'
        }
      }),
      { mode: 0o600 }
    );
    const child = spawn(
      process.execPath,
      [resolve('apps/cli/dist/index.js'), 'worker', '--config', configPath],
      { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let output = '';
    cleanup.push(async () => {
      if (!child || child.exitCode !== null || child.signalCode !== null) return;
      const running = child;
      await new Promise<void>((done) => {
        running.once('exit', () => done());
        running.kill('SIGKILL');
      });
    });
    child.stdout!.on('data', (chunk) => {
      output += chunk;
    });
    child.stderr!.on('data', (chunk) => {
      output += chunk;
    });
    await expect
      .poll(
        async () => {
          if (child!.exitCode !== null) throw new Error(`Worker exited: ${output.slice(-2500)}`);
          const result = await world.pool.query(
            "SELECT r.status FROM agent_runs r JOIN session_inputs i ON r.idempotency_key='session-input:' || i.id WHERE i.session_id=$1 AND i.actor_id='meeting-research'",
            [sessionId]
          );
          return result.rows[0]?.status;
        },
        {
          timeout: 45000,
          interval: 200,
          message: 'Independent worker must complete the saved follow-up'
        }
      )
      .toBe('succeeded');
    const savedTask = (await store.read(sessionId))!.meeting.research!.task!;
    const run = await new PgRunStore(world.pool).getRunByIdempotency(
      { tenantId: me.tenantId, workspaceId: world.config.runtime.workspaceId },
      `session-input:${savedTask.inputId}`
    );
    expect(run?.output).toContain('知伴 · 会后思考');
    expect(observed.some((value) => value.includes('价格是否造成流失'))).toBe(true);
    expect((await store.read(sessionId))?.meeting.research?.task?.inputId).toBeTruthy();
    expect(
      (
        await world.pool.query(
          "SELECT id FROM session_inputs WHERE session_id=$1 AND actor_id='meeting-research'",
          [sessionId]
        )
      ).rows
    ).toHaveLength(1);
  },
  90000
);

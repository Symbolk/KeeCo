import { afterEach, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { createECDH, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { defaultCompanionSettings } from '@keeco/contracts';
import { accountWorld, accountCookie } from './helpers/account-world.js';
import { workerCommand } from '../apps/cli/src/worker.js';
import { createModelProviderFetch } from '@keeco/model-gateway';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import webPush from 'web-push';
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

it.skipIf(!existsSync(process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml'))(
  'independent cloud workers continue a companion goal after the API closes, retaining exactly one input per wake and one failure notification',
  async () => {
    const keyRoot = await mkdtemp(join(tmpdir(), 'keeco-worker-push-'));
    cleanup.push(() => rm(keyRoot, { recursive: true, force: true }));
    const vapid = webPush.generateVAPIDKeys();
    const privateKeyFile = join(keyRoot, 'vapid');
    await writeFile(privateKeyFile, vapid.privateKey, { mode: 0o600 });
    const pushSend = vi
      .spyOn(webPush, 'sendNotification')
      .mockResolvedValue({ statusCode: 201, body: '', headers: {} });
    cleanup.push(async () => {
      pushSend.mockRestore();
    });
    let calls = 0;
    let fail = false;
    const model = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString());
      calls++;
      if (fail) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'isolated worker model failure' } }));
      } else if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(
          `data: ${JSON.stringify({ choices: [{ index: 0, delta: { role: 'assistant', content: '本轮检查完成，目标继续等待下一轮。' }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } })}\n\ndata: [DONE]\n\n`
        );
      } else {
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            choices: [
              { message: { role: 'assistant', content: '继续等待下一轮。' }, finish_reason: 'stop' }
            ],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 }
          })
        );
      }
    });
    await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve));
    cleanup.push(async () => {
      model.closeAllConnections();
      await new Promise<void>((resolve) => model.close(() => resolve()));
    });
    const world = await accountWorld(cleanup, 'companion_worker', {
      notificationPush: {
        subject: 'mailto:notifications@example.test',
        publicKey: vapid.publicKey,
        privateKeyFile
      },
      secrets: { masterKey: randomBytes(32).toString('base64') }
    });
    const registered = await world.app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'worker@example.test', password: 'isolated-worker-password-123' }
    });
    expect(registered.statusCode, registered.body).toBe(201);
    const headers = { cookie: accountCookie(registered), origin: 'http://localhost' };
    const post = (url: string, payload: object = {}) =>
      world.app.inject({ method: 'POST', url, payload, headers });
    const provider = await post('/api/v1/model-providers?scope=own', {
      providerKey: 'isolated-worker',
      name: '验收模型',
      baseUrl: `http://127.0.0.1:${(model.address() as { port: number }).port}/v1`,
      apiKey: 'isolated'
    });
    expect(provider.statusCode, provider.body).toBe(201);
    const selected = await post('/api/v1/models?scope=own', {
      providerId: provider.json().data.id,
      modelId: 'isolated-worker',
      name: '验收模型',
      upstreamModelId: 'fixture',
      protocol: 'openai.chat'
    });
    expect(selected.statusCode, selected.body).toBe(201);
    const settings = defaultCompanionSettings();
    settings.enabled = true;
    settings.continuous = true;
    settings.notifications.channels = ['in-app', 'system'];
    settings.model = { mode: 'fixed', modelId: selected.json().data.id };
    const saved = await post('/api/v1/personal-companion/settings', {
      expectedRevision: 0,
      settings
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const subscribed = await post('/api/self/v1/notifications/push/subscribe', {
      subscription: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/isolated-worker',
        keys: {
          p256dh: createECDH('prime256v1').generateKeys().toString('base64url'),
          auth: randomBytes(16).toString('base64url')
        }
      }
    });
    expect(subscribed.statusCode, subscribed.body).toBe(200);
    const ensured = await post('/api/v1/personal-companion');
    expect(ensured.statusCode, ensured.body).toBe(200);
    const sessionId = ensured.json().companion.sessionId as string;
    const draft = (await post('/api/v1/session-drafts')).json();
    const goal = await post(`/api/v1/sessions/${sessionId}/goals`, {
      draftId: draft.draftId,
      creationToken: draft.submissionToken,
      objective: '隔离验收：无客户端与 API 时后台推进',
      nextWake: new Date(Date.now() + 600_000).toISOString(),
      quota: { maxWakes: 3, maxElapsedMs: 900_000 },
      continuationPolicy: { intervalMs: 60000, maxWakes: 3 }
    });
    expect(goal.statusCode, goal.body).toBe(201);
    await world.app.close();
    await world.pool.query('UPDATE session_goals SET next_wake=now() WHERE id=$1', [
      goal.json().goal.id
    ]);
    const config = { ...world.config, artifacts: null };
    const hostResources = { modelProviderFetch: createModelProviderFetch({ allowPrivate: true }) };
    for (let attempt = 0; attempt < 6; attempt++) {
      await workerCommand(
        ['--once'],
        {
          ...config,
          runtime: { ...config.runtime, workerId: `isolated-first-${attempt}` }
        },
        hostResources
      );
      if (
        (
          await world.pool.query(
            "SELECT id FROM agent_runs WHERE session_id=$1 AND status='succeeded'",
            [sessionId]
          )
        ).rows.length
      )
        break;
    }
    expect(
      (
        await world.pool.query(
          "SELECT id FROM agent_runs WHERE session_id=$1 AND status='succeeded'",
          [sessionId]
        )
      ).rows
    ).toHaveLength(1);
    expect(
      (
        await world.pool.query('SELECT status FROM session_goals WHERE id=$1', [
          goal.json().goal.id
        ])
      ).rows[0]?.status
    ).toBe('active');
    fail = true;
    await world.pool.query('UPDATE session_goals SET next_wake=now() WHERE id=$1', [
      goal.json().goal.id
    ]);
    // Separate compositions/pools reuse durable state, with no HTTP server running.
    for (let attempt = 0; attempt < 6; attempt++) {
      await workerCommand(
        ['--once'],
        {
          ...config,
          runtime: { ...config.runtime, workerId: `isolated-worker-${attempt}` }
        },
        hostResources
      );
      const notices = await world.pool.query(
        "SELECT id FROM app_notifications WHERE source_key LIKE 'companion:%'"
      );
      if (notices.rows.length) break;
    }
    const rows = await world.pool.query('SELECT status,attention FROM session_goals WHERE id=$1', [
      goal.json().goal.id
    ]);
    expect(rows.rows[0]?.status).toBe('paused');
    expect(rows.rows[0]?.attention?.kind).toBe('execution_failed');
    expect(calls).toBeGreaterThan(0);
    expect(
      (
        await world.pool.query(
          "SELECT id FROM session_inputs WHERE session_id=$1 AND actor_id='goal-continuation'",
          [sessionId]
        )
      ).rows
    ).toHaveLength(2);
    expect(
      (
        await world.pool.query(
          "SELECT id FROM app_notifications WHERE source_key LIKE 'companion:%'"
        )
      ).rows
    ).toHaveLength(1);
    expect(pushSend).toHaveBeenCalledTimes(1);
    expect(
      (await world.pool.query('SELECT status FROM notification_push_deliveries')).rows
    ).toEqual([{ status: 'accepted' }]);
    await workerCommand(
      ['--once'],
      {
        ...config,
        runtime: { ...config.runtime, workerId: 'isolated-recovery' }
      },
      hostResources
    );
    expect(
      (
        await world.pool.query(
          "SELECT id FROM app_notifications WHERE source_key LIKE 'companion:%'"
        )
      ).rows
    ).toHaveLength(1);
  },
  180000
);

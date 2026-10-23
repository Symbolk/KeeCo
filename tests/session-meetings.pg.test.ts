import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Page } from 'playwright';
import { WebSocketServer } from 'ws';
import { afterEach, expect, it, vi } from 'vitest';
import { Context } from '@keeco/cordis';
import { createMeetingPlugin, createPgMeetingStore } from '@keeco/plugins/builtin/meeting';
import { PgSessionStore } from '@keeco/session';
import { accountWorld, accountCookie } from './helpers/account-world.js';

const cleanup: (() => Promise<unknown>)[] = [];
let inspectedPage: Page | undefined;
const evidence = resolve('.local/session-meetings-online-web');
const report = {
  isolated: true,
  backend: 'PostgreSQL',
  browser: 'Chromium without preload',
  provider: 'deterministic protocol servers',
  checks: [] as string[],
  passed: false,
  cleaned: false
};
afterEach(async () => {
  if (!report.passed && inspectedPage) {
    await mkdir(evidence, { recursive: true });
    await inspectedPage.screenshot({ path: resolve(evidence, 'failure.png') }).catch(() => {});
    await writeFile(
      resolve(evidence, 'failure.txt'),
      await inspectedPage
        .locator('body')
        .innerText()
        .catch(() => 'Page unavailable')
    );
  }
  for (const close of cleanup.splice(0).reverse()) await close();
  report.cleaned = true;
  await mkdir(evidence, { recursive: true });
  await writeFile(resolve(evidence, 'report.json'), JSON.stringify(report, null, 2));
});

it('uses the shared conversation and meeting plugin through the online Web composition with real account authentication', async () => {
  const requests: string[] = [];
  let releaseModel: (() => void) | undefined;
  let holdModel = false;
  const modelServer = createServer(async (request, response) => {
    const parts: Buffer[] = [];
    for await (const chunk of request) parts.push(chunk);
    const body = JSON.parse(Buffer.concat(parts).toString());
    const text = JSON.stringify(body.messages);
    requests.push(text);
    const meeting = text.includes('你是会议记录助手。');
    if (meeting && holdModel)
      await new Promise<void>((done) => {
        releaseModel = done;
      });
    const content = meeting
      ? JSON.stringify({
          notes: [{ text: '先完成统一会话验收', sources: [1] }],
          overview: [],
          decisions: [],
          actions: [],
          questions: []
        })
      : '会话继续正常，已读取会议资料。';
    const usage = { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 };
    if (body.stream) {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: null }] })}\n\n`
      );
      response.end(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage })}\n\ndata: [DONE]\n\n`
      );
    } else {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
          usage
        })
      );
    }
  });
  await new Promise<void>((done) => modelServer.listen(0, '127.0.0.1', done));
  cleanup.push(
    () =>
      new Promise<void>((done) => {
        releaseModel?.();
        modelServer.close(() => done());
      })
  );
  const address = modelServer.address();
  if (!address || typeof address === 'string') throw new Error('Model server unavailable');
  const asr = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((done) => asr.once('listening', done));
  cleanup.push(
    () =>
      new Promise<void>((done) => {
        for (const client of asr.clients) client.terminate();
        asr.close(() => done());
      })
  );
  let audioBytes = 0;
  asr.on('connection', (socket) => {
    let sent = false;
    socket.on('message', (raw) => {
      const frame = JSON.parse(raw.toString());
      if (frame.type === 'input_audio_buffer.append') {
        audioBytes += Buffer.from(frame.audio, 'base64').length;
        if (!sent && audioBytes > 16000) {
          sent = true;
          socket.send(
            JSON.stringify({
              type: 'transcription.completed',
              transcript: '会议决定先完成统一会话验收。'
            })
          );
        }
      } else if (frame.type === 'input_audio_buffer.commit') {
        socket.send(
          JSON.stringify({ type: 'transcription.completed', transcript: '最后一句需要保存。' })
        );
        socket.close();
      }
    });
  });
  const assets = await mkdtemp(join(tmpdir(), 'keeco-meeting-web-assets-'));
  cleanup.push(() => rm(assets, { recursive: true, force: true }));
  // Other workspace builds may replace dist/client while acceptance runs.
  // Build the same client sources into this test's own disposable asset directory.
  execFileSync(
    process.execPath,
    [resolve('src/client/node_modules/vite/bin/vite.js'), 'build', '--outDir', assets],
    { cwd: resolve('src/client'), maxBuffer: 10 << 20, stdio: 'pipe' }
  );
  const world = await accountWorld(
    cleanup,
    'meeting_online',
    {
      secrets: { masterKey: randomBytes(32).toString('base64') }
    },
    { uiDirectory: assets }
  );
  const origin = await world.app.listen({ host: '127.0.0.1', port: 0 });
  const register = (email: string) =>
    world.app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password: 'Meeting-isolated-strong-123' }
    });
  const registered = await register('meeting-owner@example.test');
  expect(registered.statusCode, registered.body).toBe(201);
  const cookie = accountCookie(registered);
  const headers = { cookie, origin, host: new URL(origin).host };
  const get = (url: string) => world.app.inject({ url, headers });
  const post = (url: string, payload: object) =>
    world.app.inject({ method: 'POST', url, headers, payload });
  const me = (await get('/api/v1/me')).json();
  const provider = await post('/api/v1/model-providers?scope=own', {
    providerKey: 'meeting-test',
    name: '会议测试',
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    apiKey: 'isolated-secret',
    ownerUserId: me.id
  });
  expect(provider.statusCode, provider.body).toBeLessThan(300);
  const model = await post('/api/v1/models?scope=own', {
    providerId: provider.json().data.id,
    modelId: 'meeting-notes',
    upstreamModelId: 'meeting-notes',
    name: { zh: '会议模型' },
    modelTypes: ['chat'],
    protocol: 'openai.chat',
    contextLength: 32768,
    maxOutputTokens: 2048
  });
  expect(model.statusCode, model.body).toBeLessThan(300);
  expect(
    (await post('/api/self/v1/models/default', { defaultModelId: model.json().data.id })).statusCode
  ).toBeLessThan(300);
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
  });
  cleanup.push(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1487, height: 1058 } });
  await context.addCookies([
    { name: cookie.split('=')[0]!, value: cookie.slice(cookie.indexOf('=') + 1), url: origin }
  ]);
  const page = await context.newPage();
  inspectedPage = page;
  page.setDefaultTimeout(15000);
  await page.goto(`${origin}/settings?section=voice`);
  expect(await page.evaluate(() => typeof (globalThis as { keecoHost?: unknown }).keecoHost)).toBe(
    'undefined'
  );
  await page.getByRole('radio', { name: /流式识别/ }).click();
  await page.getByRole('form', { name: '个人语音服务' }).waitFor();
  await page.getByRole('combobox', { name: '服务提供方' }).click();
  await page.getByText('OpenAI 兼容接口', { exact: true }).click();
  await page
    .getByLabel('WebSocket 地址', { exact: true })
    .fill(`ws://127.0.0.1:${(asr.address() as { port: number }).port}`);
  await page.getByLabel('API Key', { exact: true }).fill('isolated-speech-test');
  await page.getByRole('button', { name: '保存语音服务' }).click();
  await page.getByText('个人语音服务已保存', { exact: true }).waitFor();
  await page.goto(origin);
  const input = page.getByRole('textbox', { name: '消息输入' });
  await input.fill('保留原草稿');
  await page.getByRole('button', { name: '语音与会议', exact: true }).click();
  await page.getByRole('menuitem', { name: '会议模式', exact: true }).click();
  await page.getByRole('button', { name: '开始会议录音', exact: true }).click();
  const sessionId = new URL(page.url()).pathname.split('/').at(-1)!;
  const path = `/api/v1/sessions/${sessionId}/meeting`;
  const read = async () => {
    const result = await get(path);
    expect(result.statusCode, result.body).toBe(200);
    return result.json().meeting;
  };
  await vi.waitFor(async () => expect((await read())?.sources.length).toBeGreaterThan(0), {
    timeout: 20000
  });
  expect(audioBytes).toBeGreaterThan(16000);
  expect(await input.inputValue()).toBe('保留原草稿');
  expect(await page.getByRole('button', { name: '打开浏览器交互', exact: true }).isVisible()).toBe(
    true
  );
  report.checks.push('account_login_shared_composer_microphone_transcript_and_draft');
  await page
    .locator('.sess-meeting-pane')
    .getByText('先完成统一会话验收', { exact: true })
    .waitFor({ timeout: 30000 });
  await input.fill('根据会议资料继续回答');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await page
    .getByText('会话继续正常，已读取会议资料。', { exact: true })
    .waitFor({ timeout: 30000 });
  expect(
    requests.some(
      (request) =>
        request.includes('当前会话的会议资料') && request.includes('根据会议资料继续回答')
    )
  ).toBe(true);
  expect(new URL(page.url()).pathname).toBe(`/session/${sessionId}`);
  report.checks.push('governed_model_summary_and_same_session_chat_context');
  await input.fill('结束后保留草稿');
  await page.getByRole('button', { name: '暂停', exact: true }).click();
  await page.getByRole('button', { name: '继续录音', exact: true }).waitFor();
  const beforeResume = audioBytes;
  await page.getByRole('button', { name: '继续录音', exact: true }).click();
  await vi.waitFor(() => expect(audioBytes).toBeGreaterThan(beforeResume + 6400));
  await page.getByRole('button', { name: '结束会议', exact: true }).click();
  await vi.waitFor(async () => expect((await read()).finalized).toBe(true), { timeout: 30000 });
  const saved = await read();
  expect(saved.sources.at(-1).text).toBe('最后一句需要保存。');
  expect(saved.audioIds.length).toBe(2);
  expect(saved.sessionId).toBe(sessionId);
  expect(saved.id).toMatch(/^[\da-f-]{14}7[\da-f-]{21}$/);
  for (const id of saved.audioIds)
    expect(
      (await get(`/api/self/v1/agent-attachments/download?attachmentId=${id}`)).statusCode
    ).toBe(200);
  await page.reload();
  await page
    .locator('.sess-meeting-pane')
    .getByText('先完成统一会话验收', { exact: true })
    .waitFor();
  await page.getByText('会话继续正常，已读取会议资料。', { exact: true }).waitFor();
  expect(await input.inputValue()).toBe('结束后保留草稿');
  expect((await read()).id).toBe(saved.id);
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: resolve(evidence, 'online-meeting.png') });
  report.checks.push('pause_resume_stop_tail_audio_and_reload');
  expect((await world.app.inject({ url: path })).statusCode).toBe(401);
  const stranger = await register('meeting-stranger@example.test');
  const denied = await world.app.inject({
    url: path,
    headers: { ...headers, cookie: accountCookie(stranger) }
  });
  expect([403, 404]).toContain(denied.statusCode);
  expect(
    (
      await world.app.inject({
        method: 'POST',
        url: path,
        headers: { ...headers, origin: 'https://foreign.invalid' },
        payload: { action: 'start' }
      })
    ).statusCode
  ).toBe(403);
  const foreignAudio = new FormData();
  foreignAudio.append('file', new Blob(['isolated audio'], { type: 'audio/webm' }), 'foreign.webm');
  const uploaded = await fetch(`${origin}/api/self/v1/agent-attachments`, {
    method: 'POST',
    headers: { cookie: accountCookie(stranger), origin },
    body: foreignAudio
  });
  expect(uploaded.status).toBe(201);
  const foreignFile = (await uploaded.json()) as { id: string };
  expect([403, 404]).toContain(
    (await post(path, { action: 'audio', id: foreignFile.id })).statusCode
  );
  await world.pool.query(
    "UPDATE session_memberships SET role='viewer' WHERE session_id=$1 AND principal_id=$2",
    [sessionId, me.id]
  );
  expect((await post(path, { action: 'start' })).statusCode).toBe(403);
  await world.pool.query(
    "UPDATE session_memberships SET role='owner' WHERE session_id=$1 AND principal_id=$2",
    [sessionId, me.id]
  );
  expect(
    (await post(path, { action: 'audio', id: registered.json().accountId })).statusCode
  ).toBeGreaterThanOrEqual(400);
  report.checks.push('anonymous_other_account_and_foreign_attachment_rejected');
  // A second plugin owner shares the durable store, not an alternate domain implementation.
  const root = new Context();
  const serviceStore = createPgMeetingStore(world.pool);
  const generated = vi.fn(async () => {
    throw new Error('duplicate model call');
  });
  const plugin = root.plugin(
    createMeetingPlugin({
      store: serviceStore,
      sessions: new PgSessionStore(world.pool),
      verifyAudio: async () => {},
      generate: generated
    })
  );
  await plugin;
  cleanup.push(() => plugin.dispose());
  const actor = { accountId: registered.json().accountId, userId: me.id, tenantId: me.tenantId };
  const originalEvidence = await root.meeting.evidence(actor, sessionId, {});
  expect(originalEvidence.items).toEqual(saved.sources);
  expect(originalEvidence.next).toBeNull();
  expect(originalEvidence.audio.savedAttachments).toBe(saved.audioIds.length);
  await expect(
    root.meeting.evidence({ ...actor, accountId: stranger.json().accountId }, sessionId, {})
  ).rejects.toMatchObject({ statusCode: 403 });
  report.checks.push(
    'postgres_meeting_evidence_matches_original_sources_and_rejects_other_account'
  );
  await post(path, { action: 'start' });
  await post(path, {
    action: 'append',
    position: saved.sources.length + 1,
    elapsedMs: saved.durationMs + 1,
    text: '并发整理验证'
  });
  holdModel = true;
  cleanup.push(async () => {
    releaseModel?.();
  });
  await post(path, { action: 'analyze', modelId: model.json().data.id });
  await vi.waitFor(() => expect(releaseModel).toBeTypeOf('function'));
  expect(
    (
      await root.meeting.command(actor, sessionId, {
        action: 'analyze',
        modelId: model.json().data.id
      })
    ).meeting.analysis
  ).toBe('running');
  expect(generated).not.toHaveBeenCalled();
  // Expired jobs are recovered without rewriting a live job during plugin startup.
  await world.pool.query(
    "UPDATE session_meeting_calls SET created_at=now()-interval '160 seconds' WHERE status='running'"
  );
  expect((await root.meeting.get(actor, sessionId)).meeting?.analysis).toBe('failed');
  releaseModel!();
  await vi.waitFor(async () =>
    expect(
      (
        await world.pool.query(
          "SELECT count(*)::int AS n FROM session_meeting_calls WHERE status='running'"
        )
      ).rows[0].n
    ).toBe(0)
  );
  report.checks.push('cross_instance_analysis_deduplication_and_expired_call_recovery');
  const calls = (
    await world.pool.query('SELECT status,model_fingerprint,usage FROM session_meeting_calls')
  ).rows;
  expect(
    calls.some((call) => call.status === 'succeeded' && call.model_fingerprint && call.usage)
  ).toBe(true);
  expect(
    (
      await world.pool.query('SELECT count(*)::int AS n FROM sessions WHERE tenant_id=$1', [
        me.tenantId
      ])
    ).rows[0].n
  ).toBe(1);
  await post('/api/v1/auth/logout', {});
  expect((await get(path)).statusCode).toBe(401);
  report.checks.push('model_audit_single_session_and_logout_revocation');
  report.passed = true;
}, 150000);

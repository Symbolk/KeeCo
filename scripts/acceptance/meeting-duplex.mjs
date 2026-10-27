// Isolated real meeting owner/UI checks. Synthetic microphone and ASR transport only.
/* global document, innerWidth, navigator, window, DOMException */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { meetingModelReply, sendMeetingModelReply } from './meeting-model.mjs';
import { chromium, _electron } from 'playwright';
import { electronBinary } from '../lib/electron-binary.mjs';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer } from 'ws';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-meeting-duplex-'));
const evidence = resolve(process.argv[2] ?? '.local/meeting-duplex');
const report = {
  passed: false,
  cleaned: false,
  isolated: true,
  realModel: false,
  realAsr: false,
  microphone: 'synthetic device, real PCM capture and Opus encoding; simulated ASR/model',
  checks: [],
  layouts: [],
  pageErrors: []
};
let host, browser, page, vite, speech, provider, desktopApp;
const desktop = process.argv.includes('--desktop');
let modelFailed = true;
let modelCalls = 0;
let firstDefinitions;
let audioBytes = 0;
const until = async (read, timeout = 20000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await read();
    if (value) return value;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error('meeting_strip_condition_timed_out');
};
await mkdir(evidence, { recursive: true });
try {
  vite = await createViteServer({
    root: resolve('src/client'),
    configFile: resolve('src/client/vite.config.ts'),
    cacheDir: join(root, 'vite'),
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }
  });
  await vite.listen();
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`,
    key = randomBytes(32),
    cookieName = `meeting_strip_${randomBytes(6).toString('hex')}`;
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: { mode: 'local-default', localOrigin: origin, cookieName },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: vite.resolvedUrls.local[0].replace(/\/$/, '') } }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'isolated-meeting-strip',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated-meeting-strip', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  const login = await host.accounts.localDefault({ ip: null, userAgent: 'isolated-meeting-strip' });
  let context;
  if (desktop) {
    const entry = join(root, 'main.cjs');
    await writeFile(
      entry,
      `const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>{new BrowserWindow({show:false,width:1440,height:1000,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}}).loadURL('about:blank');});`
    );
    desktopApp = await _electron.launch({
      executablePath: electronBinary(),
      args: [
        entry,
        '--user-data-dir=' + join(root, 'desktop-profile'),
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream'
      ],
      env: { ...process.env, NODE_OPTIONS: '', ELECTRON_RUN_AS_NODE: '' }
    });
    context = desktopApp.context();
    report.runtime = await desktopApp.evaluate(({ BrowserWindow }) => ({
      electron: process.versions.electron,
      chromium: process.versions.chrome,
      hidden: !BrowserWindow.getAllWindows()[0].isVisible(),
      backgroundThrottling: BrowserWindow.getAllWindows()[0].webContents.backgroundThrottling
    }));
  } else {
    browser = await chromium.launch({
      headless: true,
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    });
    context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  }
  await context.addCookies([{ name: cookieName, value: login.login.token, url: origin }]);
  await context.addInitScript(() => {
    window.__meetingMicrophoneMissing = false;
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (constraints) =>
      window.__meetingMicrophoneMissing
        ? Promise.reject(new DOMException('No microphone', 'NotFoundError'))
        : original(constraints);
  });
  const api = async (path, data) => {
    const response =
      data === undefined
        ? await context.request.get(origin + path)
        : await context.request.post(origin + path, { headers: { origin }, data });
    assert.ok([200, 201].includes(response.status()), `${path}: ${await response.text()}`);
    return response.json();
  };
  speech = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((done) => speech.once('listening', done));
  speech.on('connection', (client, request) => {
    assert.equal(request.headers.authorization, 'Bearer isolated-strip-speech');
    client.on('message', (raw) => {
      const frame = JSON.parse(raw.toString());
      if (frame.type === 'input_audio_buffer.append')
        audioBytes += Buffer.from(frame.audio, 'base64').length;
      if (frame.type === 'input_audio_buffer.commit') client.close(1000);
    });
  });
  await api('/api/self/v1/asr-preference/update', {
    mode: 'stream',
    provider: 'openai_compatible',
    providerConfig: {
      baseUrl: `ws://127.0.0.1:${speech.address().port}`,
      apiKey: 'isolated-strip-speech'
    }
  });
  provider = createHttpServer(async (request, response) => {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    modelCalls++;
    firstDefinitions ??= body.tools?.map((tool) => tool.function.name);
    if (modelFailed) {
      response.writeHead(401, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'isolated provider failure' } }));
      return;
    }
    sendMeetingModelReply(response, body, meetingModelReply(body));
  });
  await new Promise((done) => provider.listen(0, '127.0.0.1', done));
  const registered = await api('/api/v1/model-providers?scope=own', {
    providerKey: 'meeting-duplex',
    name: '隔离整理模型',
    baseUrl: 'http://127.0.0.1:' + provider.address().port + '/v1',
    apiKey: 'fixture-only'
  });
  const model = await api('/api/v1/models?scope=own', {
    providerId: registered.data.id,
    modelId: 'meeting-duplex',
    name: '隔离整理模型',
    upstreamModelId: 'meeting-duplex',
    protocol: 'openai.chat'
  });
  await api('/api/self/v1/models/default', { defaultModelId: model.data.id });
  const { capabilities } = await api('/api/v1/account/capability-authorizations');
  const grants = capabilities.filter((item) =>
    [
      'agent.capabilities',
      'session.meeting.read',
      'session.meeting.next',
      'session.meeting.update'
    ].includes(item.id)
  );
  assert.equal(grants.length, 4);
  await api('/api/v1/account/capability-settings/batch', {
    enabled: true,
    items: grants.map((item) => ({
      capability: item.id,
      revision: item.settingsRevision,
      definitionDigest: item.definitionDigest
    }))
  });
  const me = await api('/api/v1/me');
  const sessionId = newEntityId();
  await host.runtime.context.personalLocalSessions.store.createSession({
    sessionId,
    tenantId: me.tenantId,
    workspaceId: configSchema.parse({}).runtime.workspaceId,
    ownerType: 'human',
    ownerId: me.id,
    title: '录音条隔离验收',
    now: new Date()
  });
  const path = `/api/v1/sessions/${sessionId}/meeting`;
  await api(path, { action: 'start' });
  await api(path, { action: 'state', status: 'paused', durationMs: 0 });
  page = desktopApp ? await desktopApp.firstWindow() : await context.newPage();
  await page.setViewportSize({ width: 1440, height: 1000 });
  page.setDefaultTimeout(20000);
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.goto(origin);
  const onboarding = page.getByRole('button', { name: '先看看工作台', exact: true });
  await onboarding.waitFor({ state: 'visible', timeout: 2000 }).catch(() => {});
  if (await onboarding.isVisible()) await onboarding.click();
  await page.goto(origin + '/session/' + sessionId);
  const strip = page.getByRole('region', { name: '会议录音', exact: true });
  await strip.getByRole('button', { name: '继续录音', exact: true }).click();
  await strip.getByRole('button', { name: '暂停', exact: true }).waitFor();
  await until(() => audioBytes > 6400);
  const startedAt = Date.now();
  const say = (text) => {
    for (const client of speech.clients)
      client.send(JSON.stringify({ type: 'transcription.completed', transcript: text }));
  };
  say('先完成语音输入测试，离线回放需要确认。');
  await until(() => modelCalls > 0, 10000);
  report.firstTaskLatencyMs = Date.now() - startedAt;
  assert.ok(report.firstTaskLatencyMs < 10000);
  await until(async () => (await api(path)).meeting.analysis === 'failed');
  assert.ok(firstDefinitions.includes('session_meeting_next'));
  assert.ok(firstDefinitions.includes('session_meeting_update'));
  await strip.getByRole('button', { name: '重试整理', exact: true }).waitFor();
  await strip.getByText('录音中', { exact: true }).waitFor();
  say('配置保存失败，原因还需要调查。');
  await until(async () => (await api(path)).meeting.sources.length === 2);
  assert.equal((await api(path)).meeting.analysis, 'failed');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    assert.equal(await strip.getByRole('button', { name: '暂停', exact: true }).isEnabled(), true);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true
    );
    await page.screenshot({ path: join(evidence, 'failed-' + width + '.png') });
  }
  modelFailed = false;
  const retry = strip.getByRole('button', { name: '重试整理', exact: true });
  await retry.focus();
  await page.keyboard.press('Enter');
  await until(async () => (await api(path)).meeting.processedThrough === 2);
  const running = (await api(path)).meeting;
  assert.equal(running.status, 'recording');
  assert.equal(running.analysis, 'running');
  say('小林先检查配置，下次会议前给结论。');
  await until(async () => (await api(path)).meeting.processedThrough === 3);
  assert.equal((await api(path)).meeting.task.submissionToken, running.task.submissionToken);
  report.checks.push(
    'first stable transcript starts analysis; provider failure preserves capture and new transcript; keyboard retry continues the same recording and later updates the same task'
  );
  // Cross a real minute boundary to exercise timer, encoder rotation and saved playback.
  await until(async () => (await api(path)).meeting.audioSegments?.length >= 1, 70000);
  await until(async () => {
    const value = await strip.getByRole('timer').innerText();
    return /^01:0[2-9]$/.test(value);
  }, 15000);
  report.clock = await strip.getByRole('timer').innerText();
  assert.equal((await api(path)).meeting.status, 'recording');
  await page.setViewportSize({ width: 1440, height: 1000 });
  const pane = page.getByRole('complementary', { name: '会议记录', exact: true });
  if (!(await pane.isVisible()))
    await page.getByRole('button', { name: '会议记录', exact: true }).click();
  const audio = pane.locator('audio');
  await audio.waitFor();
  await audio.evaluate(async (element) => {
    await element.play();
  });
  await until(() => audio.evaluate((element) => element.currentTime > 0 && !element.paused));
  report.playback = await audio.evaluate((element) => ({
    readyState: element.readyState,
    currentTime: element.currentTime,
    error: element.error?.code ?? null
  }));
  await audio.evaluate((element) => element.pause());
  await page.screenshot({ path: join(evidence, 'live-desktop.png') });
  await strip.getByRole('button', { name: '结束会议', exact: true }).click();
  await until(async () => {
    const m = (await api(path)).meeting;
    return m.status === 'ended' && m.finalized && m.analysis === 'idle';
  });
  const ended = (await api(path)).meeting;
  assert.equal(ended.sources.length, 3);
  assert.ok(ended.audioSegments.length >= 2);
  report.checks.push(
    'real minute boundary keeps timer and capture advancing; independently saved audio plays; ending capture finalizes all transcript without a new task'
  );
  await page.reload();
  await strip.getByText('会议已结束', { exact: true }).waitFor();
  assert.equal(await strip.getByRole('button', { name: '暂停', exact: true }).count(), 0);
  report.modelCalls = modelCalls;
  report.audioSegments = ended.audioSegments.length;
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  if (page) {
    report.visiblePage = (
      await page
        .locator('body')
        .innerText()
        .catch(() => '')
    ).slice(-9000);
    await page.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  }
  process.exitCode = 1;
} finally {
  await desktopApp?.close();
  await browser?.close();
  for (const socket of speech?.clients ?? []) socket.terminate();
  if (speech) await new Promise((done) => speech.close(done));
  await host?.close();
  if (provider) {
    provider.closeAllConnections();
    await new Promise((done) => provider.close(done));
  }
  await vite?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

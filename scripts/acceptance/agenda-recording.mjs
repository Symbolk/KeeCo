// Isolated real meeting owner/UI checks. Synthetic microphone and ASR transport only.
/* global document, innerWidth, navigator, window, DOMException, getComputedStyle */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer } from 'ws';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-agenda-recording-'));
const evidence = resolve(process.argv[2] ?? '.local/agenda-recording');
const report = {
  passed: false,
  cleaned: false,
  isolated: true,
  realModel: false,
  realAsr: false,
  microphone: 'explicit synthetic browser device; no physical microphone or external ASR',
  checks: [],
  layouts: [],
  launches: [],
  pageErrors: []
};
let host, browser, page, vite, speech;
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
        id: 'isolated-agenda-recording',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated-agenda-recording', key }),
        historical: async () => null,
        close: async () => {},
        openMeetingUrl: async (url) => {
          report.launches.push(url);
          return { requested: true, target: 'client' };
        }
      }
    }
  );
  const login = await host.accounts.localDefault({
    ip: null,
    userAgent: 'isolated-agenda-recording'
  });
  browser = await chromium.launch({
    headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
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
    assert.equal(response.status(), 200, `${path}: ${await response.text()}`);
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

  const { source } = await api('/api/v1/meeting-agenda', {
    action: 'create-source',
    provider: 'tencent-meeting',
    label: '隔离会议来源'
  });
  const { event } = await api('/api/v1/meeting-agenda', {
    action: 'create-event',
    sourceId: source.id,
    commandKey: 'agenda-recording',
    event: {
      title: '隔离会议记录验收',
      text: 'https://meeting.tencent.com/s/isolated',
      startsAt: new Date(Date.now() + 60000).toISOString(),
      endsAt: new Date(Date.now() + 3600000).toISOString()
    }
  });
  page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.goto(origin);
  const onboarding = page.getByRole('button', { name: '先看看工作台', exact: true });
  await onboarding.waitFor({ state: 'visible', timeout: 2000 }).catch(() => {});
  if (await onboarding.isVisible()) await onboarding.click();
  const card = page.getByRole('article', { name: '隔离会议记录验收', exact: true });
  const open = card.getByRole('button', { name: '打开会议', exact: true });
  const dialog = page.getByRole('dialog', { name: '隔离会议记录验收', exact: true });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await open.focus();
    await page.keyboard.press('Enter');
    await dialog.waitFor();
    assert.equal(report.launches.length, 0);
    assert.equal(
      (await api('/api/v1/meeting-agenda')).events.find((e) => e.id === event.id).meetingBinding,
      undefined
    );
    const only = dialog.getByRole('button', { name: '仅打开会议', exact: true });
    const record = dialog.getByRole('button', { name: '打开会议并开启会议记录', exact: true });
    assert.equal(await only.isEnabled(), true);
    assert.equal(await record.isEnabled(), true);
    await until(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await only.hover();
    await page.waitForTimeout(350);
    report.layouts.push({
      width,
      dialog: await dialog.boundingBox(),
      appearance: await dialog.evaluate((el) => ({
        opacity: getComputedStyle(el).opacity,
        visibility: getComputedStyle(el).visibility,
        text: el.textContent
      }))
    });
    await dialog.evaluate(async (el) => {
      await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {})));
    });
    await page.screenshot({
      path: join(evidence, 'dialog-' + width + '.png'),
      animations: 'disabled'
    });
    await only.focus();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await open.evaluate((el) => document.activeElement === el), true);
  }
  report.checks.push('dialog_keyboard_focus_mobile_and_no_side_effects_on_open');
  await open.click();
  await dialog.getByRole('button', { name: '仅打开会议', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(report.launches.length, 1);
  assert.equal(
    (await api('/api/v1/meeting-agenda')).events.find((e) => e.id === event.id).meetingBinding,
    undefined
  );
  assert.equal(await card.getByText('已请求打开客户端', { exact: true }).count(), 0);
  report.checks.push('only_open_launches_without_creating_session_or_recording');
  await open.click();
  await dialog.getByRole('button', { name: '打开会议并开启会议记录', exact: true }).click();
  await page.waitForURL(
    (url) => url.pathname.startsWith('/session/') && url.searchParams.get('meeting') === '1'
  );
  const snapshot = await api('/api/v1/meeting-agenda');
  const sessionId = snapshot.events.find((e) => e.id === event.id).meetingBinding.sessionId;
  const meetingPath = '/api/v1/sessions/' + sessionId + '/meeting';
  await until(async () => (await api(meetingPath)).meeting?.status === 'recording');
  await until(() => audioBytes > 0);
  assert.equal(report.launches.length, 2);
  report.checks.push('explicit_record_action_starts_shared_recording_and_streams_audio');
  const strip = page.getByRole('region', { name: '会议录音', exact: true });
  await page.getByRole('button', { name: '对话', exact: true }).click();
  await strip.waitFor();
  await page.screenshot({ path: join(evidence, 'recording.png') });
  await strip.getByRole('button', { name: '暂停', exact: true }).click();
  await until(async () => (await api(meetingPath)).meeting?.status === 'paused');
  await page.reload();
  const conversation = page.getByRole('button', { name: '对话', exact: true });
  if (await conversation.isVisible()) await conversation.click();
  await strip.waitFor();
  assert.notEqual((await api(meetingPath)).meeting.status, 'recording');
  assert.equal(report.launches.length, 2);
  report.checks.push('pause_persists_and_reload_does_not_record_or_launch_again');
  report.audioBytes = audioBytes;
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  if (page) await page.screenshot({ path: join(evidence, 'failed.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await vite?.close();
  await new Promise((done) => (speech ? speech.close(done) : done()));
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

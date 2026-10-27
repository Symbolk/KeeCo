/* global document, innerWidth */
// Real authorized qwen + ASR through the actual workspace desktop host.
// Audio is prerecorded speech, captured by Chromium's file microphone. No model/ASR responses are fabricated.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { WebSocketServer } from 'ws';
import { DatabaseSync } from 'node:sqlite';
import { _electron } from 'playwright';
import { createServer as createViteServer } from 'vite';
import { electronBinary } from '../lib/electron-binary.mjs';
import { allocateLoopbackPort } from '../../apps/desktop/dist/config-bootstrap.js';
import { openConnectedCodingModel } from './connected-coding-model.ts';

const evidence = resolve(process.argv[2] ?? '.local/meeting-real-desktop');
const conversationChecks = process.argv.includes('--conversation');
const operationChecks = process.argv.includes('--operation-origin');
const root = await mkdtemp(join(tmpdir(), 'keeco-real-meeting-'));
const data = join(root, 'data');
const report = {
  passed: false,
  cleaned: false,
  realModel: true,
  realAsr: true,
  microphone:
    'prerecorded Chinese speech through desktop getUserMedia; physical microphone deferred by user',
  installedPackage: false,
  checks: [],
  pageErrors: [],
  speech: [],
  samples: []
};
let provider, host, page, speech, backendPid, origin, meetingPath, vite;
let audioBytes = 0;
const streams = new Set();
const pendingSpeech = new Set();
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(read, label, ms = 120000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const result = await read();
    if (result) return result;
    await pause(400);
  }
  throw new Error('Timed out: ' + label);
}
async function api(path, body) {
  const r =
    body === undefined
      ? await page.context().request.get(origin + path)
      : await page.context().request.post(origin + path, { headers: { origin }, data: body });
  assert.ok([200, 201].includes(r.status()), path + ': HTTP ' + r.status());
  return r.json();
}
async function meeting() {
  const m = (await api(meetingPath)).meeting;
  if (m.analysis === 'failed')
    throw new Error('Real meeting analysis failed: ' + (m.error ?? 'unknown'));
  return m;
}
function operationEvidence(sessionId) {
  const db = new DatabaseSync(join(data, 'data/keeco.sqlite3'), { readOnly: true });
  try {
    return {
      inputs: db.prepare('SELECT id, actor_type, actor_id, content FROM session_inputs WHERE session_id=? ORDER BY input_seq').all(sessionId),
      items: db.prepare('SELECT id AS item_id, kind, payload FROM session_items WHERE session_id=?').all(sessionId)
    };
  } finally { db.close(); }
}
try {
  await mkdir(evidence, { recursive: true });
  await mkdir(data, { recursive: true });
  provider = await openConnectedCodingModel('/Users/zhpeng/.keeco-dev', 'sophnet/qwen3.7-max');
  report.model = provider.model;
  report.calls = provider.calls;
  report.speechChecks = provider.speechChecks;
  report.sourceHostBefore = JSON.parse(
    await readFile('/Users/zhpeng/.keeco-dev/run/desktop-status.json', 'utf8')
  ).backend.pid;
  const selectedSpeech = provider.speechModels.find((m) => m.modelId === 'fun-asr-realtime');
  assert(selectedSpeech, 'Authorized real speech model required');
  report.speechModel = selectedSpeech.name;
  // Three separated discussions, including a changed deadline. Silence leaves time for live notes.
  const phrases = [
    '现在开始桌面会议验收。我们讨论离线录音回放。小林负责检查播放器，原计划周五交付。',
    '补充刚才的安排。播放器必须能定位到原文对应的录音。交付日期改到下周一，不再是周五。',
    '最后确认，预算还没有批准，不能写成已经通过。小王负责核对预算，下次会议前给结论。'
  ];
  const parts = [];
  let format;
  for (let i = 0; i < phrases.length; i++) {
    const file = join(root, `speech-${i}.wav`);
    execFileSync('/usr/bin/say', [
      '-v',
      'Tingting',
      '-o',
      file,
      '--file-format=WAVE',
      '--data-format=LEI16@16000',
      phrases[i]
    ]);
    const wav = await readFile(file);
    for (let offset = 12; offset + 8 <= wav.length;) {
      const size = wav.readUInt32LE(offset + 4),
        kind = wav.toString('ascii', offset, offset + 4);
      if (kind === 'fmt ') format = wav.subarray(offset + 8, offset + 24);
      if (kind === 'data') parts.push(wav.subarray(offset + 8, offset + 8 + size));
      offset += 8 + size + (size % 2);
    }
    parts.push(Buffer.alloc(32000 * 30));
  }
  const pcm = Buffer.concat(parts),
    header = Buffer.alloc(44);
  header.write('RIFF');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  format.copy(header, 20);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  const audio = join(root, 'meeting.wav');
  await writeFile(audio, Buffer.concat([header, pcm]));
  report.inputDurationSeconds = pcm.length / 32000;
  // Authenticated loopback protocol adapter; only real recognized events cross it.
  const speechKey = randomBytes(32).toString('hex');
  speech = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((done) => speech.once('listening', done));
  speech.on('connection', (socket, req) => {
    if (req.headers.authorization !== `Bearer ${speechKey}`) return socket.close(1008);
    const opened = provider.openSpeech(selectedSpeech.id);
    let sending = Promise.resolve();
    socket.on('message', (raw) => {
      const frame = JSON.parse(raw.toString());
      sending = sending
        .then(async () => {
          const upstream = await opened;
          if (frame.type === 'input_audio_buffer.append') {
            const pcm = Buffer.from(frame.audio, 'base64');
            audioBytes += pcm.length;
            await upstream.sendAudio(pcm);
          } else if (frame.type === 'input_audio_buffer.commit') await upstream.finish();
        })
        .catch(() => {
          if (socket.readyState === 1)
            socket.send(
              JSON.stringify({ type: 'error', error: { message: 'speech_relay_failed' } })
            );
        });
    });
    const pump = (async () => {
      const upstream = await opened;
      streams.add(upstream);
      socket.on('close', () => void upstream.close());
      for await (const event of upstream.events()) {
        report.speech.push({
          kind: event.kind,
          at: new Date().toISOString(),
          ...(event.kind === 'final' ? { text: event.text } : {})
        });
        if (socket.readyState !== 1) break;
        if (event.kind === 'final' || event.kind === 'partial')
          socket.send(
            JSON.stringify({
              type: `transcription.${event.kind === 'final' ? 'completed' : 'partial'}`,
              transcript: event.text
            })
          );
        else if (event.kind === 'error')
          socket.send(JSON.stringify({ type: 'error', error: { message: 'real_speech_failed' } }));
        else if (event.kind === 'ended') socket.close(1000);
      }
    })().catch(() => socket.close(1011));
    pendingSpeech.add(pump);
    void pump.finally(() => pendingSpeech.delete(pump));
  });
  vite = await createViteServer({
    root: resolve('src/client'),
    configFile: resolve('src/client/vite.config.ts'),
    cacheDir: join(root, 'vite'),
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }
  });
  await vite.listen();
  const port = await allocateLoopbackPort();
  origin = `http://127.0.0.1:${port}`;
  const template = await readFile('apps/desktop/resources/config.desktop.yaml', 'utf8');
  await writeFile(
    join(data, 'config.yaml'),
    template
      .replaceAll('{{port}}', String(port))
      .replaceAll('{{dataRoot}}', data)
      .replace('cookieName: keeco_desktop', 'cookieName: keeco_real_meeting_acceptance') +
      `\ndev:\n  ui:\n    upstream: ${new URL(vite.resolvedUrls.local[0]).origin}\n`,
    { mode: 0o600 }
  );
  host = await _electron.launch({
    executablePath: electronBinary(),
    args: [
      resolve('apps/desktop'),
      `--user-data-dir=${join(root, 'browser')}`,
      '--data-root',
      data,
      '--node-binary',
      process.execPath,
      '--no-tray',
      '--acceptance',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--disable-features=AudioServiceSandbox',
      `--use-file-for-fake-audio-capture=${audio}%noloop`
    ],
    env: { ...process.env, NODE_OPTIONS: '', ELECTRON_RUN_AS_NODE: '' },
    timeout: 90000
  });
  page = await host.firstWindow();
  page.setDefaultTimeout(25000);
  page.on('pageerror', (e) => report.pageErrors.push(e.message));
  const status = await until(async () => {
    const s = await readFile(join(data, 'run/desktop-status.json'), 'utf8')
      .then(JSON.parse)
      .catch(() => null);
    if (s?.backend.phase === 'failed') throw new Error(s.backend.lastError?.code);
    return s?.backend.phase === 'ready' ? s : null;
  }, 'desktop backend ready');
  backendPid = status.backend.pid;
  report.runtime = {
    electron: await host.evaluate(() => process.versions.electron),
    vault: status.vault.backend,
    backendPid
  };
  await page.waitForURL(/^http:\/\/127\.0\.0\.1:/);
  await until(
    async () => (await page.context().request.get(origin + '/api/v1/me')).status() === 200,
    'local identity'
  );
  await api('/api/self/v1/asr-preference/update', {
    mode: 'stream',
    provider: 'openai_compatible',
    providerConfig: { baseUrl: `ws://127.0.0.1:${speech.address().port}`, apiKey: speechKey }
  });
  const registered = await api('/api/v1/model-providers?scope=own', {
    providerKey: 'real-meeting',
    name: '真实会议隔离验收',
    baseUrl: provider.baseUrl,
    apiKey: provider.apiKey
  });
  const model = (
    await api('/api/v1/models?scope=own', {
      providerId: registered.data.id,
      modelId: 'real-meeting',
      name: provider.model.name,
      upstreamModelId: 'real-meeting',
      protocol: 'openai.chat'
    })
  ).data;
  await api(`/api/v1/models/update?scope=own&id=${model.id}`, {
    contextLength: provider.model.contextLength,
    maxOutputTokens: 4096,
    protocolCapabilities: {
      'openai.chat': {
        parameterProfile: {
          revision: 'real-meeting-v1',
          controls: [],
          assistantReasoning:
            provider.model.reasoningReplayProtocol === 'assistant-reasoning-v1' ? 'replay' : 'omit'
        }
      }
    }
  });
  await api('/api/self/v1/models/default', { defaultModelId: model.id });
  const { capabilities } = await api('/api/v1/account/capability-authorizations');
  const grants = capabilities.filter((c) =>
    [
      'agent.capabilities',
      'session.meeting.read',
      'session.meeting.next',
      'session.meeting.update'
    ].includes(c.id)
  );
  assert.equal(grants.length, 4);
  await api('/api/v1/account/capability-settings/batch', {
    enabled: true,
    items: grants.map((c) => ({
      capability: c.id,
      revision: c.settingsRevision,
      definitionDigest: c.definitionDigest
    }))
  });
  await page.reload();
  const skip = page.getByRole('button', { name: '先看看工作台', exact: true });
  if (await skip.isVisible()) await skip.click();
  await page.getByRole('button', { name: '语音与会议', exact: true }).click();
  await page.getByRole('menuitem', { name: '会议模式', exact: true }).click();
  await page.waitForURL(/\/session\/[^/?]+\?meeting=1/);
  const sessionId = new URL(page.url()).pathname.split('/').pop();
  meetingPath = `/api/v1/sessions/${sessionId}/meeting`;
  report.sessionId = sessionId;
  await page.getByRole('button', { name: '开始录音并整理', exact: true }).click();
  console.log('STARTED real desktop recording, real ASR, real qwen');
  const strip = page.getByRole('region', { name: '会议录音', exact: true });
  await until(() => audioBytes > 6400, 'desktop audio reaches real ASR');
  await until(async () => (await meeting()).sources.length > 0, 'real recognized transcript');
  const first = await until(async () => {
    const m = await meeting();
    return m.processedThrough > 0 ? m : null;
  }, 'qwen live digest');
  assert.equal(first.status, 'recording');
  assert(first.digest.currentDiscussion?.length, 'Real model must supply cited current discussion');
  report.samples.push({ stage: 'first-live', meeting: first });
  if (operationChecks) {
    const facts = operationEvidence(sessionId);
    assert.equal(facts.inputs.filter(input => input.actor_type === 'human').length, 0);
    const operation = facts.inputs.find(input => input.id === first.task.inputId);
    assert(operation);
    assert.equal(operation.actor_type, 'service');
    assert.equal(operation.actor_id, 'meeting-organizer');
    assert.deepEqual(JSON.parse(operation.content), first.task.request);
    assert.equal(first.task.request.kind, 'meeting.organize');
    assert.equal(first.task.request.meetingId, first.id);
    assert(!Object.hasOwn(first.task.request, 'text'));
    assert.equal(facts.items.find(item => item.item_id === `input:${operation.id}`)?.kind, 'notice');
    await page.getByText('会议整理已开启', { exact: true }).waitFor();
    report.operation = { serviceActor: true, structuredRequest: true, noInventedHumanInput: true, visibleOperation: true };
  }
  console.log('LIVE_DIGEST ' + first.processedThrough);
  const pane = page.getByRole('complementary', { name: '会议记录', exact: true });
  if (!(await pane.isVisible()))
    await page.getByRole('button', { name: '会议记录', exact: true }).click();
  await pane.getByRole('heading').first().waitFor();
  if (conversationChecks) {
    const toggle = page.locator('.sess-process-toggle').last();
    await until(
      async () => (await toggle.getAttribute('aria-expanded')) === 'false',
      'background process folded'
    );
    assert.equal(await page.getByRole('region', { name: '计划', exact: true }).count(), 0);
    await toggle.focus();
    await page.keyboard.press('Enter');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    await page.keyboard.press('Enter');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    const transcript = page.getByRole('region', { name: '会议实时转写', exact: true });
    assert.equal(
      await transcript.getByRole('button', { name: '展开原文' }).getAttribute('aria-expanded'),
      'false'
    );
    await transcript.getByRole('button', { name: '展开原文' }).click();
    await transcript.getByText(first.sources[0].text, { exact: true }).waitFor();
    await transcript.getByRole('button', { name: '收起原文' }).click();
    const input = page.locator('textarea.agent-composer__input:visible').first();
    await input.fill('请保留预算未审批这一点。');
    report.captionHeight = await strip
      .getByLabel('当前转写')
      .boundingBox()
      .then((box) => box.height);
  }
  await page.screenshot({ path: join(evidence, 'live.png') });
  // Keep actual capture running while the main window is hidden.
  report.runtime.backgroundThrottling = await host.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().includes('/session/')
    );
    const throttled = w.webContents.getBackgroundThrottling();
    w.hide();
    return throttled;
  });
  assert.equal(report.runtime.backgroundThrottling, false);
  const later = await until(
    async () => {
      const m = await meeting();
      return m.sources.some((s) => s.text.includes('预算')) &&
        m.processedThrough === m.sources.length &&
        m.audioSegments.length > 0
        ? m
        : null;
    },
    'later speech and live revision while hidden',
    180000
  );
  report.samples.push({ stage: 'later-live', meeting: later });
  assert.equal(later.status, 'recording');
  assert.equal(later.task.submissionToken, first.task.submissionToken);
  report.clock = await strip.getByRole('timer').innerText();
  if (conversationChecks) {
    assert.equal(
      await page.locator('textarea.agent-composer__input:visible').first().inputValue(),
      '请保留预算未审批这一点。'
    );
    assert.equal(
      await page.locator('.sess-process-toggle').last().getAttribute('aria-expanded'),
      'false'
    );
    assert.equal(await page.locator('.sess-round-pin-card').count(), 0);
    assert.equal(
      await strip
        .getByLabel('当前转写')
        .boundingBox()
        .then((box) => box.height),
      report.captionHeight
    );
    report.conversation = {
      keyboardDisclosure: true,
      transcriptOptIn: true,
      draftPreserved: true,
      captionHeightStable: true,
      noAutomaticPromptPin: true
    };
  }
  await host.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().includes('/session/'))
      .showInactive()
  );
  if (operationChecks) {
    const supplement = '请保留预算未审批这一点。';
    const input = page.locator('textarea.agent-composer__input:visible').first();
    await input.fill(supplement);
    await input.press('Enter');
    await until(() => operationEvidence(sessionId).inputs.some(row => row.actor_type === 'human'), 'actual user supplement admitted');
    const human = operationEvidence(sessionId).inputs.filter(row => row.actor_type === 'human');
    assert.equal(human.length, 1);
    const content = JSON.parse(human[0].content);
    assert.equal(typeof content === 'string' ? content : content.text, supplement);
    report.operation.actualSupplementPreserved = true;
    await page.screenshot({ path: join(evidence, 'supplement.png') });
  }
  await strip.getByRole('button', { name: '结束会议', exact: true }).click({ noWaitAfter: true });
  let ended = await until(
    async () => {
      const m = await meeting();
      return m.status === 'ended' && m.finalized && m.analysis === 'idle' ? m : null;
    },
    'final real qwen minutes',
    180000
  );
  await until(async () => {
    const detail = await api(`/api/v1/sessions/${sessionId}`);
    return !detail.liveRun && !detail.inputs.some(input =>
      input.kind !== 'context' && ['accepted', 'queued', 'steer_pending', 'attached'].includes(input.status)
    );
  }, 'shared task and actual user supplement settle after final save', 180000);
  ended = await meeting();
  report.taskSettled = true;
  report.samples.push({ stage: 'final', meeting: ended });
  assert.equal(ended.processedThrough, ended.sources.length);
  assert(ended.audioSegments.length >= 2);
  assert(
    ended.digest.actions.some((a) => a.owner.includes('小林') && a.due.includes('下周一')),
    'Corrected deadline must replace the old commitment'
  );
  assert(
    ended.digest.questions.some((p) => p.text.includes('预算')),
    'Unapproved budget must remain unresolved'
  );
  assert.equal(ended.digest.currentDiscussion?.length ?? 0, 0);
  report.quality = {
    correctedDeadline: true,
    unapprovedBudget: true,
    currentDiscussionCleared: true,
    topics: [
      ...new Set(
        Object.entries(ended.digest)
          .filter(([key]) => key !== 'overview')
          .flatMap(([, points]) => points ?? [])
          .map((p) => p.topic)
          .filter(Boolean)
      )
    ]
  };

  const audioEl = pane.locator('audio');
  await audioEl.waitFor();
  await audioEl.evaluate((el) => el.play());
  await until(
    () => audioEl.evaluate((el) => el.currentTime > 0 && !el.paused),
    'saved audio playback'
  );
  report.playback = await audioEl.evaluate((el) => ({
    readyState: el.readyState,
    currentTime: el.currentTime,
    error: el.error?.code ?? null
  }));
  await audioEl.evaluate((el) => el.pause());
  await pane.getByRole('heading').first().waitFor();
  await page.screenshot({ path: join(evidence, 'final.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: join(evidence, 'narrow.png') });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.reload();
  await strip.getByText('会议已结束', { exact: true }).waitFor();
  assert.deepEqual((await meeting()).digest, ended.digest);
  report.checks.push(
    'actual desktop host and OS keychain; real qwen and ASR; live updates during recording; hidden-window capture; final minutes; saved audio playback; reload persistence'
  );
  report.audioBytes = audioBytes;
  assert.deepEqual(report.pageErrors, []);
  assert(provider.calls.every((call) => call.status === 'succeeded'));
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  report.sourceHostAfter = await readFile(
    '/Users/zhpeng/.keeco-dev/run/desktop-status.json',
    'utf8'
  )
    .then((s) => JSON.parse(s).backend.pid)
    .catch(() => null);
  process.exitCode = 1;
  if (page) {
    report.visiblePage = (
      await page
        .locator('body')
        .innerText()
        .catch(() => '')
    ).slice(-12000);
    if (meetingPath) report.failedMeeting = await api(meetingPath).catch(() => null);
    try {
      const db = new DatabaseSync(join(data, 'data/keeco.sqlite3'), { readOnly: true });
      try {
        report.failureInputs = db.prepare('SELECT id, status, blocked_reason, actor_type FROM session_inputs').all();
        report.failureRuns = db.prepare('SELECT id,status,failure FROM agent_runs').all();
      } finally { db.close(); }
      const log = await readFile(join(data, 'logs/backend.log'), 'utf8');
      report.failureLog = log.split('\n').filter(line => /error|Error|failed|invalid/.test(line) && !/apiKey|authorization|cookie|credentialRef/i.test(line)).slice(-25);
    } catch (error) { report.diagnosticFailure = error.message; }
    await page.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  }
} finally {
  await host?.close();
  for (const s of speech?.clients ?? []) s.terminate();
  await Promise.allSettled([...streams].map((s) => s.close()));
  await Promise.allSettled(pendingSpeech);
  if (speech) await new Promise((done) => speech.close(done));
  await provider?.close();
  await vite?.close();
  if (backendPid)
    await until(
      async () => {
        try {
          process.kill(backendPid, 0);
          return false;
        } catch {
          return true;
        }
      },
      'backend cleanup',
      20000
    );
  await rm(root, { recursive: true, force: true });
  const name = `KeeCo Acceptance ${createHash('sha256').update(data).digest('hex').slice(0, 16)}`;
  const cleaned = spawnSync('/usr/bin/security', [
    'delete-generic-password',
    '-s',
    `${name} Safe Storage`
  ]);
  report.cleaned = cleaned.status === 0 || cleaned.status === 44;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(
    JSON.stringify({
      passed: report.passed,
      cleaned: report.cleaned,
      error: report.error,
      calls: report.calls,
      report: join(evidence, 'report.json')
    })
  );
}

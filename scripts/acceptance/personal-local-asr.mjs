// Isolated desktop UI -> microphone/worklet -> local SQLite ASR -> provider.
// Default: deterministic provider, synthetic microphone; --real: user configures provider.
/* global document, window, getComputedStyle, innerWidth, HTMLAnchorElement, location */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { WebSocketServer } from 'ws';
import { _electron, chromium } from 'playwright';
import { allocateLoopbackPort } from '../../apps/desktop/dist/config-bootstrap.js';

const real = process.argv.includes('--real');
const web = process.argv.includes('--web');
const visual = process.argv.includes('--visual');
const intelligence = process.argv.includes('--intelligence') || visual;
const meeting = process.argv.includes('--meeting') || intelligence;
assert.ok(!intelligence || !real, 'Intelligence acceptance uses an isolated model protocol server');
const root = await mkdtemp(join(tmpdir(), 'keeco-asr-acceptance-'));
const data = join(root, 'data');
const evidence = resolve(
  (web ? '.local/web-' : '.local/') +
    (visual
      ? 'unified-meeting-design'
      : intelligence
        ? 'personal-local-meeting-live'
        : meeting
          ? real
            ? 'personal-local-meeting-real'
            : 'personal-local-meeting'
          : real
            ? 'personal-local-asr-real'
            : 'personal-local-asr')
);
const report = {
  isolated: true,
  surface: web ? 'web' : 'desktop',
  mode: visual ? 'visual-only' : 'acceptance',
  provider: real ? 'user-configured' : 'deterministic-protocol-server',
  microphone: 'synthetic-audio-via-getUserMedia',
  osPermissionPromptTested: false,
  installedPackage: false,
  checks: [],
  cleaned: false
};
const require = createRequire(import.meta.url);
let host, browser, page, upstream, backendPid, modelServer;
let modelCalls = 0;
let audioBytes = 0;
let nonzeroAudioBytes = 0;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const until = async (read, ms = 60000) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await pause(200);
  }
  throw new Error('Isolated ASR acceptance timed out');
};
const check = async (name) => {
  report.checks.push(name);
  console.log(`PASS ${name}`);
};
try {
  await mkdir(data, { recursive: true });
  await mkdir(evidence, { recursive: true });
  const audio = join(root, 'speech.wav');
  execFileSync('/usr/bin/say', [
    '-v',
    'Tingting',
    '-o',
    audio,
    '--file-format=WAVE',
    '--data-format=LEI16@16000',
    '今天我们测试语音输入。请把这句话转换成文字。'
  ]);
  // Normalize macOS's extra WAV chunks to a canonical PCM fixture.
  const synthesized = await readFile(audio);
  const chunks = new Map();
  for (let offset = 12; offset + 8 <= synthesized.length;) {
    const size = synthesized.readUInt32LE(offset + 4);
    chunks.set(
      synthesized.toString('ascii', offset, offset + 4),
      synthesized.subarray(offset + 8, offset + 8 + size)
    );
    offset += 8 + size + (size % 2);
  }
  const format = chunks.get('fmt ');
  const samples = chunks.get('data');
  assert.ok(format && samples && samples.some((byte) => byte !== 0));
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + samples.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  format.copy(header, 20, 0, 16);
  header.write('data', 36);
  header.writeUInt32LE(samples.length, 40);
  await writeFile(audio, Buffer.concat([header, samples]));
  const port = await allocateLoopbackPort();
  const template = await readFile('apps/desktop/resources/config.desktop.yaml', 'utf8');
  const config = template
    .replaceAll('{{port}}', String(port))
    .replaceAll('{{origin}}', `http://127.0.0.1:${port}`)
    .replaceAll('{{dataRoot}}', data.replaceAll('\\', '/'))
    .replace('cookieName: keeco_desktop', 'cookieName: keeco_asr_acceptance');
  await writeFile(
    join(data, 'config.yaml'),
    config +
      (process.argv.includes('--dev-ui')
        ? '\ndev:\n  ui:\n    upstream: http://127.0.0.1:5173\n'
        : ''),
    { mode: 0o600 }
  );
  host = await _electron.launch({
    executablePath: require('electron'),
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
      // Electron's audio utility sandbox cannot read the temporary WAV on macOS.
      // Test process only; production launch and renderer sandbox stay unchanged.
      '--disable-features=AudioServiceSandbox',
      `--use-file-for-fake-audio-capture=${audio}`
    ],
    env: { ...process.env, NODE_OPTIONS: '', ELECTRON_RUN_AS_NODE: '' },
    timeout: 60000
  });
  page = await host.firstWindow();
  await page.waitForURL(/^http:\/\/127\.0\.0\.1:/);
  if (web) {
    browser = await chromium.launch({
      headless: !real,
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        `--use-file-for-fake-audio-capture=${audio}`
      ]
    });
    page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    assert.equal(await page.evaluate(() => typeof window.keecoHost), 'undefined');
  }
  await page.setViewportSize({ width: 1487, height: 1058 });
  report.meetingCommands = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && /\/sessions\/[^/]+\/meeting$/.test(request.url())) {
      const body = request.postDataJSON();
      report.meetingCommands.push({
        action: body.action,
        status: body.status,
        position: body.position
      });
    }
  });
  report.captureFlags = await host.evaluate(({ app }) => ({
    fake: app.commandLine.hasSwitch('use-fake-device-for-media-stream'),
    file: app.commandLine.getSwitchValue('use-file-for-fake-audio-capture')
  }));
  await host.evaluate(({ BrowserWindow }, interactive) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.on('page-title-updated', (event) => event.preventDefault());
      window.setTitle('KeeCo 语音隔离验收');
      if (!interactive) {
        window.webContents.setBackgroundThrottling(false);
        window.setIgnoreMouseEvents(true);
        window.setFocusable(false);
        window.showInactive();
      }
    }
  }, real);
  const status = await until(async () => {
    const s = await readFile(join(data, 'run/desktop-status.json'), 'utf8')
      .then(JSON.parse)
      .catch(() => null);
    if (s?.backend.phase === 'failed') throw new Error(s.backend.lastError?.code);
    return s?.backend.phase === 'ready' ? s : null;
  });
  backendPid = status.backend.pid;
  await page.waitForURL(/^http:\/\/127\.0\.0\.1:/);
  await page.getByRole('textbox', { name: '消息输入' }).waitFor();
  const ordinaryRailWidth = await page
    .locator('.workspace-rail')
    .evaluate((el) => el.getBoundingClientRect().width);
  const pref = () =>
    page.evaluate(async () => {
      const r = await fetch('/api/self/v1/asr-preference');
      if (!r.ok) throw new Error(`ASR preference status ${r.status}`);
      return r.json();
    });
  assert.equal((await pref()).mode, 'stream');
  await check('shared_client_boots_with_personal_stream_preference');
  await page.goto(`http://127.0.0.1:${port}/settings?section=voice`);
  await page.getByRole('form', { name: '个人语音服务' }).waitFor();
  if (real) {
    console.log(
      'AWAITING_USER_ASR_CONFIG: 在独立 KeeCo Acceptance 窗口填写并保存个人语音服务；不要把密钥发到聊天。'
    );
    await until(async () => {
      try {
        return (await pref()).configured;
      } catch (error) {
        // The user can refresh/navigate while entering settings; Vite may also
        // reload the workspace UI. Retry only transient page-context changes.
        if (/Execution context was destroyed|Cannot find context/.test(error.message)) return false;
        throw error;
      }
    }, 15 * 60000);
    report.selectedProvider = (await pref()).provider;
  } else {
    upstream = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise((done) => upstream.once('listening', done));
    upstream.on('connection', (socket, req) => {
      assert.equal(req.headers.authorization, 'Bearer isolated-speech-test');
      let stableSent = false;
      socket.on('message', (raw) => {
        const frame = JSON.parse(raw.toString());
        if (frame.type === 'input_audio_buffer.append') {
          const pcm = Buffer.from(frame.audio, 'base64');
          audioBytes += pcm.length;
          nonzeroAudioBytes += pcm.reduce((count, byte) => count + (byte !== 0 ? 1 : 0), 0);
          if (audioBytes > 6400)
            socket.send(JSON.stringify({ type: 'transcription.partial', text: '今天我们测试' }));
          if (intelligence && !stableSent && audioBytes > 16000) {
            stableSent = true;
            socket.send(
              JSON.stringify({
                type: 'transcription.completed',
                transcript: '会议决定先完成语音输入测试，负责人和时间待确认。'
              })
            );
          }
        }
        if (frame.type === 'input_audio_buffer.commit') {
          // Delayed final verifies that stop does not discard the tail after 2 seconds.
          setTimeout(() => {
            socket.send(
              JSON.stringify({
                type: 'transcription.completed',
                transcript: '今天我们测试语音输入。请把这句话转换成文字。'
              })
            );
            socket.close();
          }, 2500);
        }
      });
    });
    await page.getByRole('combobox', { name: '服务提供方' }).click();
    await page.getByText('OpenAI 兼容接口', { exact: true }).click();
    await page
      .getByLabel('WebSocket 地址', { exact: true })
      .fill(`ws://127.0.0.1:${upstream.address().port}`);
    await page.getByLabel('API Key', { exact: true }).fill('isolated-speech-test');
    await page.getByRole('button', { name: '保存语音服务' }).click();
    await page.getByText('个人语音服务已保存', { exact: true }).waitFor();
  }
  const saved = await pref();
  assert.equal(saved.configured, true);
  assert.equal(typeof saved.providerConfig.apiKey, 'object');
  await check('configuration_saved_through_ui_and_masked_by_api');
  if (intelligence) {
    modelServer = createServer(async (request, response) => {
      const parts = [];
      for await (const part of request) parts.push(part);
      const body = JSON.parse(Buffer.concat(parts).toString());
      modelCalls += 1;
      const message = body.messages.find(
        (message) =>
          message.role === 'user' &&
          typeof message.content === 'string' &&
          message.content.startsWith('你是会议记录助手。')
      );
      const content =
        typeof message?.content === 'string'
          ? message.content
          : (JSON.stringify(message?.content) ?? '');
      const chat = !message;
      if (chat)
        report.chatHasMeetingContext = JSON.stringify(body.messages).includes('先完成语音输入测试');
      const final = content.includes('会议录音已停止');
      report.modelRequests ??= [];
      if (!chat)
        report.modelRequests.push({ final, hasTail: content.includes('请把这句话转换成文字。') });
      const digest = chat
        ? '聊天与会议并行正常，已收到当前会议上下文。'
        : JSON.stringify({
            notes: [
              { text: final ? '语音输入测试已进入收尾' : '实时捕捉语音测试重点', sources: [1] }
            ],
            overview: [{ text: '讨论语音输入测试', sources: [1] }],
            decisions: [{ text: '先完成语音输入测试', sources: [1] }],
            actions: [{ text: '完成语音输入测试', owner: '待确认', due: '待确认', sources: [1] }],
            questions: []
          });
      if (!chat) await pause(6000);
      const usage = { prompt_tokens: 50, completion_tokens: 40, total_tokens: 90 };
      if (body.stream) {
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.write(
          `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: digest }, finish_reason: null }] })}\n\n`
        );
        response.end(
          `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage })}\n\ndata: [DONE]\n\n`
        );
      } else {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            choices: [{ message: { role: 'assistant', content: digest }, finish_reason: 'stop' }],
            usage
          })
        );
      }
    });
    await new Promise((done) => modelServer.listen(0, '127.0.0.1', done));
    await page.evaluate(async (baseUrl) => {
      const post = async (url, body) => {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-keeco-client-app': 'app' },
          body: JSON.stringify(body)
        });
        if (!response.ok)
          throw new Error(`Isolated model setup ${response.status}: ${await response.text()}`);
        return response.json();
      };
      const provider = (
        await post('/api/v1/model-providers?scope=own', {
          providerKey: 'meeting-acceptance',
          name: '会议隔离验收',
          baseUrl,
          apiKey: 'isolated-model-key'
        })
      ).data;
      const model = (
        await post('/api/v1/models?scope=own', {
          providerId: provider.id,
          modelId: 'meeting-notes',
          upstreamModelId: 'meeting-notes',
          displayName: '会议隔离模型',
          protocol: 'openai.chat'
        })
      ).data;
      await post('/api/self/v1/models/default', { defaultModelId: model.id });
    }, `http://127.0.0.1:${modelServer.address().port}/v1`);
  }
  await page.goto(`http://127.0.0.1:${port}/`);
  const input = page.getByRole('textbox', { name: '消息输入' });
  const skipOnboarding = page.getByRole('button', { name: '先看看工作台', exact: true });
  await skipOnboarding
    .waitFor({ timeout: 5000 })
    .then(() => skipOnboarding.click())
    .catch(() => undefined);
  await input.fill('原有草稿：');
  report.captureProbe = await page.evaluate(async () => {
    const stream = await globalThis.navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
    });
    const context = new globalThis.AudioContext();
    await context.resume();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    source.connect(analyser);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const samples = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    const result = {
      settings: stream.getAudioTracks()[0].getSettings(),
      peak: Math.max(...samples.map(Math.abs))
    };
    stream.getTracks().forEach((track) => track.stop());
    await context.close();
    return result;
  });
  if (meeting) {
    const uploaded = [];
    page.on('response', async (response) => {
      if (
        response.url().endsWith('/api/self/v1/agent-attachments') &&
        response.request().method() === 'POST' &&
        response.ok()
      )
        uploaded.push(await response.json());
    });
    await page.getByRole('button', { name: '打开扩展菜单', exact: true }).click();
    assert.equal(await page.getByRole('menuitem', { name: '会议录音', exact: true }).count(), 0);
    await page.getByRole('button', { name: '打开扩展菜单', exact: true }).click();
    await page.getByRole('button', { name: '语音与会议', exact: true }).click();
    await page.getByRole('menuitem', { name: '会议模式', exact: true }).waitFor();
    await page.screenshot({ path: join(evidence, 'voice-menu.png') });
    await page.getByRole('menuitem', { name: '会议模式', exact: true }).click();
    await page.getByRole('button', { name: '开始会议录音', exact: true }).click();
    await until(
      async () =>
        real ? (await page.getByRole('timer').innerText()) !== '00:00' : audioBytes > 6400,
      20000
    );
    const sessionUrl = page.url();
    const sessionId = new URL(sessionUrl).pathname.split('/').at(-1);
    const readMeeting = () =>
      page.evaluate(
        async (id) => (await (await fetch(`/api/v1/sessions/${id}/meeting`)).json()).meeting,
        sessionId
      );
    assert.equal(
      await page.locator('.workspace-rail').evaluate((el) => el.getBoundingClientRect().width),
      ordinaryRailWidth,
      'Meeting must not resize the shared navigation'
    );
    assert.equal(
      await page.getByRole('button', { name: '打开浏览器交互', exact: true }).isVisible(),
      true
    );
    assert.equal(await page.locator('.agent-home-composer-meeting').count(), 0);
    await check('meeting_keeps_shared_navigation_composer_and_browser_entry');
    assert.equal((await input.inputValue()).trim(), '原有草稿：');
    if (intelligence) {
      await until(async () => {
        const value = await readMeeting();
        if (value?.analysis === 'failed') throw new Error(value.error);
        return report.modelRequests?.length > 0;
      });
      await input.fill('请简短说明目前的决定');
      await page.getByRole('button', { name: '发送', exact: true }).click();
      await page
        .getByText('聊天与会议并行正常，已收到当前会议上下文。', { exact: true })
        .waitFor({ timeout: 30000 });
      assert.equal(page.url(), sessionUrl);
      assert.equal(report.chatHasMeetingContext, true);
      await check('chat_runs_in_same_session_with_live_meeting_context');
      await page
        .locator('.sess-meeting-pane')
        .getByText('实时捕捉语音测试重点', { exact: true })
        .waitFor({ timeout: 60000 });
      await page.getByLabel('会议主动总结').first().waitFor();
      await check('proactive_summary_without_a_user_question');
      await page.getByRole('button', { name: '定位转写 1', exact: true }).first().click();
      assert.equal(
        await page.locator('.sess-meeting-original li[data-selected="true"]').count(),
        1
      );
      await page.getByRole('tab', { name: 'AI 整理', exact: true }).click();
      await check('notes_minutes_and_source_navigation_update_while_recording');
      await input.fill('保留的会议聊天草稿');
      const recordingBeforeTabs = await readMeeting();
      const bytesBeforeTabs = audioBytes;
      const flatTabs = await page.locator('.sess-meeting-tabs').evaluate((el) => {
        const selected = el.querySelector('[aria-selected="true"]');
        return {
          background: getComputedStyle(el).backgroundColor,
          radius: getComputedStyle(selected).borderRadius,
          shadow: getComputedStyle(selected).boxShadow
        };
      });
      assert.equal(flatTabs.background, 'rgba(0, 0, 0, 0)');
      assert.equal(flatTabs.radius, '0px');
      assert.equal(flatTabs.shadow, 'none');
      await page.getByRole('button', { name: '新建标签页', exact: true }).click();
      await page.getByRole('tab', { name: '新标签页', exact: true }).waitFor();
      assert.equal(await page.locator('.sess-meeting-pane').isVisible(), false);
      await until(async () => audioBytes > bytesBeforeTabs);
      assert.equal((await readMeeting()).status, recordingBeforeTabs.status);
      assert.equal((await input.inputValue()).trim(), '保留的会议聊天草稿');
      await page.getByRole('tab', { name: '会议记录', exact: true }).click();
      await page.getByRole('button', { name: '关闭标签页：新标签页', exact: true }).click();
      await page.getByRole('button', { name: '展开为完整视图', exact: true }).click();
      assert.equal(
        await page.locator('.sess-workspace.agent-document-conversation').isVisible(),
        false
      );
      await page.getByRole('button', { name: '恢复左右分栏', exact: true }).click();
      await page.getByRole('button', { name: '收起标签页', exact: true }).click();
      assert.equal(await page.locator('.sess-meeting-pane').isVisible(), false);
      await page.getByRole('button', { name: '会议记录', exact: true }).click();
      assert.equal(await page.locator('.sess-meeting-pane').isVisible(), true);
      assert.equal((await input.inputValue()).trim(), '保留的会议聊天草稿');
      const bytesBeforeClose = audioBytes;
      await page.getByRole('button', { name: '关闭标签页：会议记录', exact: true }).click();
      assert.equal(await page.locator('.sess-meeting-pane').count(), 0);
      await until(async () => audioBytes > bytesBeforeClose);
      assert.equal((await readMeeting()).status, recordingBeforeTabs.status);
      await page.getByRole('button', { name: '会议记录', exact: true }).click();
      await page.locator('.sess-meeting-pane').waitFor();
      await check('meeting_workspace_tabs_keep_capture_and_chat_draft_with_flat_navigation');

      await page.screenshot({ path: join(evidence, 'live.png'), scale: 'css' });
    } else await pause(9000);
    if (visual) {
      await page.getByRole('button', { name: '暂停', exact: true }).click();
      await page.getByRole('button', { name: '继续录音', exact: true }).waitFor();
      await until(async () => uploaded.length === 1);
      await until(async () =>
        page.getByRole('button', { name: '继续录音', exact: true }).isEnabled()
      );
      await page.setViewportSize({ width: 840, height: 900 });
      await page.screenshot({ path: join(evidence, 'compact.png'), scale: 'css' });
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
        false
      );
      await check('desktop_and_compact_design_capture');
      await page.setViewportSize({ width: 1487, height: 1058 });
      await page
        .locator('.workspace-rail')
        .getByRole('link', { name: '资料：文件与资料、知识库、收藏夹', exact: true })
        .click();
      await page.waitForURL(/\/files(?:[/?#]|$)/);
      await until(
        async () =>
          (await page
            .locator('.workspace-rail')
            .evaluate((el) => el.getBoundingClientRect().width)) === ordinaryRailWidth,
        5000
      );
      assert.equal(
        await page.locator('.workspace-rail').evaluate((el) => el.getBoundingClientRect().width),
        ordinaryRailWidth
      );
      await page.screenshot({ path: join(evidence, 'other-page.png'), scale: 'css' });
      await page
        .locator('.workspace-rail')
        .getByRole('link', { name: '此刻', exact: true })
        .click();
      await page.getByRole('link', { name: '新会话', exact: true }).click();
      await until(
        async () =>
          (await page
            .locator('.workspace-rail')
            .evaluate((el) => el.getBoundingClientRect().width)) === ordinaryRailWidth,
        5000
      );
      assert.equal(
        await page.locator('.workspace-rail').evaluate((el) => el.getBoundingClientRect().width),
        ordinaryRailWidth
      );
      await page.getByRole('textbox', { name: '消息输入' }).fill('普通聊天的独立草稿');
      assert.equal(await page.locator('.sess-meeting-strip:visible').count(), 0);
      assert.equal(await page.locator('.agent-home-composer-meeting:visible').count(), 0);
      await page.screenshot({ path: join(evidence, 'ordinary-chat.png'), scale: 'css' });
      await check('meeting_styles_do_not_leak_to_other_pages_or_new_chat');
    } else {
      await input.fill('保留的会议聊天草稿');
      await page.getByRole('button', { name: '暂停', exact: true }).click();
      await page.getByRole('button', { name: '继续录音', exact: true }).waitFor();
      await until(async () => uploaded.length === 1);
      assert.equal((await readMeeting()).status, 'paused');
      await page.getByRole('button', { name: '继续录音', exact: true }).click();
      await page.getByRole('button', { name: '暂停', exact: true }).waitFor();
      await pause(1500);
      await page.getByRole('button', { name: '结束会议', exact: true }).click();
      await until(async () => uploaded.length === 2);
      await until(async () => (await readMeeting()).status === 'ended');
      if (intelligence) {
        await until(async () => (await readMeeting()).finalized, 60000);
        await page
          .locator('.sess-meeting-pane')
          .getByText('语音输入测试已进入收尾', { exact: true })
          .waitFor();
        assert.ok(report.modelRequests.at(-1).final);
        assert.ok(report.modelRequests.some((request) => request.hasTail));
        await check('final_minutes_include_stop_tail_and_proactive_feedback');
      }
      const saved = await readMeeting();
      assert.equal(saved.sessionId, sessionId);
      assert.equal(saved.audioIds.length, 2);
      assert.ok(saved.sources.some((source) => source.text.includes('请把这句话转换成文字')));
      assert.equal((await input.inputValue()).trim(), '保留的会议聊天草稿');
      for (const file of uploaded) {
        const bytes = await page.evaluate(
          async (id) =>
            (
              await (
                await fetch(`/api/self/v1/agent-attachments/download?attachmentId=${id}`)
              ).arrayBuffer()
            ).byteLength,
          file.id
        );
        assert.equal(bytes, file.sizeBytes);
      }
      await page.getByLabel('会议录音回放 1', { exact: true }).evaluate(async (audio) => {
        await audio.play();
        audio.pause();
        if (audio.error) throw new Error('audio decode failed');
      });
      report.nonzeroAudioBytes = nonzeroAudioBytes;
      assert.ok(real || nonzeroAudioBytes > 0);
      await check('pause_resume_tail_audio_playback_and_unchanged_chat_draft');
      await page.screenshot({ path: join(evidence, 'meeting.png'), scale: 'css' });
      const callsBeforeReload = modelCalls;
      await page.reload();
      await page.getByRole('button', { name: '会议记录', exact: true }).waitFor();
      assert.equal((await input.inputValue()).trim(), '保留的会议聊天草稿');
      const restored = await readMeeting();
      assert.deepEqual(restored.sources, saved.sources);
      assert.deepEqual(restored.digest, saved.digest);
      assert.deepEqual(restored.audioIds, saved.audioIds);
      assert.equal(modelCalls, callsBeforeReload);
      const sessions = await page.evaluate(
        async () => await (await fetch('/api/v1/sessions')).json()
      );
      report.sessionListing = sessions;
      const rows = sessions.sessions ?? sessions.items ?? sessions.data?.sessions ?? [];
      assert.equal(rows.length, 1, 'meeting and analysis must not create extra sessions');
      await page.getByRole('button', { name: '关闭标签页：会议记录', exact: true }).click();
      await page.reload();
      await page.getByRole('button', { name: '会议记录', exact: true }).waitFor();
      assert.equal(await page.locator('.sess-meeting-pane').count(), 0);
      await page.getByRole('button', { name: '会议记录', exact: true }).click();
      await page.evaluate(() => {
        const originalClick = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () {
          if (this.download === '会议笔记与纪要.md') {
            this.addEventListener('click', (event) => event.preventDefault(), { once: true });
            window.__meetingExport = fetch(this.href).then((response) => response.text());
          }
          return originalClick.call(this);
        };
      });
      await page.getByRole('button', { name: '导出', exact: true }).click();
      const markdown = await page.evaluate(() => window.__meetingExport);
      assert.ok(markdown.includes('请把这句话转换成文字'));
      assert.ok(markdown.includes('语音输入测试已进入收尾'));
      await writeFile(join(evidence, 'meeting-export.md'), markdown);
      await page.setViewportSize({ width: 840, height: 900 });
      await page.screenshot({ path: join(evidence, 'compact.png'), scale: 'css' });
      assert.ok(await page.locator('.sess-meeting-pane').isVisible());
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth + 1
      );
      assert.equal(overflow, false);
      await check('pane_preference_export_and_compact_layout');
      report.modelCalls = modelCalls;
      report.meeting = restored;
      await check('durable_same_session_record_reload_without_extra_sessions');
    }
  } else {
    await page.getByRole('button', { name: '语音与会议', exact: true }).click();
    await page.getByRole('menuitem', { name: '语音输入', exact: true }).click();
    await page.getByRole('button', { name: '停止语音输入', exact: true }).waitFor();
    if (real) await pause(9000);
    else await until(async () => audioBytes > 6400, 10000);
    report.audioBeforeStop = audioBytes;
    report.draftBeforeStop = await input.inputValue();
    await page.getByRole('button', { name: '停止语音输入', exact: true }).click();
    await until(async () => {
      const value = await input.inputValue();
      return value.includes('语音输入') && value.includes('文字') && value.startsWith('原有草稿：')
        ? value
        : null;
    }, 30000);
    report.transcript = await input.inputValue();
    report.audioBytes = real ? null : audioBytes;
    report.nonzeroAudioBytes = real ? null : nonzeroAudioBytes;
    if (!real) assert.ok(audioBytes > 6400 && nonzeroAudioBytes > 0);
    await page.getByRole('button', { name: '语音与会议', exact: true }).waitFor();
    await check('microphone_audio_reaches_provider_and_final_text_preserves_draft');
    await page.screenshot({ path: join(evidence, 'transcribed.png') });
  }
  // Only --intelligence submits model calls, to its isolated protocol server.
  report.passed = true;
} catch (error) {
  report.failure = error.message;
  report.audioBytes = audioBytes;
  report.modelCalls = modelCalls;
  if (page) {
    if (intelligence)
      report.analysisFailure = await page
        .evaluate(async () => {
          const raw = Object.entries(globalThis.localStorage).find(([key]) =>
            key.startsWith('keeco.meeting.live.')
          )?.[1];
          const draft = raw ? JSON.parse(raw) : null;
          const sessionId = location.pathname.split('/').at(-1);
          const get = async (suffix) =>
            (await fetch(`/api/v1/sessions/${sessionId}${suffix}`)).json();
          return {
            draft,
            meeting: sessionId ? await get('/meeting') : null,
            detail: sessionId ? await get('') : null,
            items: sessionId ? await get('/items?before=9007199254740991&limit=200') : null
          };
        })
        .catch(() => null);
    report.failureDraft = await page
      .getByRole('textbox', { name: '消息输入' })
      .inputValue()
      .catch(() => 'unavailable');
    report.failureUi = await page
      .locator('body')
      .innerText()
      .catch(() => 'unavailable');
    report.failureLayout = await page
      .evaluate(() => ({
        rail: document.querySelector('.workspace-rail')?.getBoundingClientRect().width,
        surfaces: Array.from(document.querySelectorAll('.unified-surface')).map((el) => ({
          hidden: el.hasAttribute('hidden'),
          label: el.getAttribute('aria-label'),
          meeting: !!el.querySelector('[data-meeting-active="true"]')
        }))
      }))
      .catch(() => null);
    await page.screenshot({ path: join(evidence, 'failure.png') }).catch(() => undefined);
  }
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (host)
    await host.close().catch(() => {
      report.shutdownFailed = true;
    });
  if (backendPid)
    await until(async () => {
      try {
        process.kill(backendPid, 0);
        return false;
      } catch {
        return true;
      }
    }).catch(() => {
      report.shutdownFailed = true;
    });
  if (upstream)
    await new Promise((done) => {
      for (const client of upstream.clients) client.terminate();
      upstream.close(done);
    });
  if (modelServer) await new Promise((done) => modelServer.close(done));
  if (!report.shutdownFailed) {
    await rm(root, { recursive: true, force: true });
    const name = `KeeCo Acceptance ${createHash('sha256').update(data).digest('hex').slice(0, 16)}`;
    const result = spawnSync('/usr/bin/security', [
      'delete-generic-password',
      '-s',
      `${name} Safe Storage`
    ]);
    report.cleaned = result.status === 0 || result.status === 44;
  }
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}

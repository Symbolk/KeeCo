// Real Electron + current workspace UI + isolated SQLite/profile/cookie. Scripted model only.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { _electron } from 'playwright';
import { allocateLoopbackPort } from '../../apps/desktop/dist/config-bootstrap.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-companion-window-'));
const evidence = resolve('.local/companion-window');
const report = { passed: false, cleaned: false, isolated: true, realModel: false, checks: [] };
let desktop, widget, inspectFailure;
const modelTrace = [];
const responseText = '已在 KeeCo 日程中创建 AOS 中层会议，10 月 29 日 10:00–11:00。未发送邀请。';
const model = createServer(async (req, res) => {
  if (req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'companion-fixture', object: 'model' }] }));
    return;
  }
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  const tools = body.tools ?? [];
  modelTrace.push({
    tools: tools.map((t) => t.function.name),
    results: (body.messages ?? []).filter((m) => m.role === 'tool').map((m) => m.content)
  });
  const name = (id) =>
    tools.find((t) => t.function.name === id || t.function.name === id.replaceAll('.', '_'))
      ?.function.name;
  const messages = body.messages ?? [];
  const toolMessages = messages
    .slice(messages.findLastIndex((m) => m.role === 'user') + 1)
    .filter((m) => m.role === 'tool');
  const hasCreated = toolMessages.some((m) => JSON.stringify(m).includes('invitationsSent'));
  const hasRead = toolMessages.some(
    (m) => JSON.stringify(m).includes('sources') && JSON.stringify(m).includes('events')
  );
  let call;
  if (!hasCreated) {
    const operation = !name('agenda.events.create')
      ? 'agent.capabilities'
      : !hasRead
        ? 'agenda.events.read'
        : 'agenda.events.create';
    const args =
      operation === 'agent.capabilities'
        ? { names: ['agenda.events.read', 'agenda.events.create'] }
        : operation === 'agenda.events.read'
          ? { from: '2026-10-29T00:00:00+08:00', until: '2026-10-30T00:00:00+08:00' }
          : {
              title: 'AOS 中层会议',
              startsAt: '2026-10-29T10:00:00+08:00',
              endsAt: '2026-10-29T11:00:00+08:00'
            };
    if (name(operation))
      call = {
        id: 'fixture-call-' + toolMessages.length,
        type: 'function',
        function: { name: name(operation), arguments: JSON.stringify(args) }
      };
  }
  if (modelTrace.length === 1) await new Promise((done) => setTimeout(done, 12_000));
  const message = {
    role: 'assistant',
    content: call ? null : responseText,
    ...(call ? { tool_calls: [call] } : {})
  };
  if (body.stream) {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'fixture-completion',
          choices: [
            {
              index: 0,
              delta: { ...message, ...(call ? { tool_calls: [{ index: 0, ...call }] } : {}) },
              finish_reason: null
            }
          ]
        }) +
        '\n\n'
    );
    res.end(
      'data: ' +
        JSON.stringify({
          id: 'fixture-completion',
          choices: [{ index: 0, delta: {}, finish_reason: call ? 'tool_calls' : 'stop' }],
          usage: { prompt_tokens: 20, completion_tokens: 20, total_tokens: 40 }
        }) +
        '\n\ndata: [DONE]\n\n'
    );
  } else {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        id: 'fixture-completion',
        choices: [{ index: 0, message, finish_reason: call ? 'tool_calls' : 'stop' }],
        usage: { prompt_tokens: 20, completion_tokens: 20, total_tokens: 40 }
      })
    );
  }
});
async function launch() {
  desktop = await _electron.launch({
    args: [
      `--user-data-dir=${join(root, 'browser')}`,
      resolve('apps/desktop'),
      '--data-root',
      join(root, 'data'),
      '--node-binary',
      process.execPath,
      '--no-tray',
      '--acceptance'
    ],
    timeout: 60000
  });
  const main = await desktop.firstWindow();
  await main.waitForURL((url) => url.protocol === 'http:', { timeout: 60000 });
  return main;
}
async function assertStationary(label) {
  // Observe the real native window for multiple old 300 ms debounce periods.
  const observation = await desktop.evaluate(async ({ BrowserWindow, screen }) => {
    const window = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().includes('/companion-widget')
    );
    const samples = [];
    for (let i = 0; i < 12; i++) {
      samples.push({
        bounds: window.getBounds(),
        minimum: window.getMinimumSize(),
        maximum: window.getMaximumSize(),
        area: screen.getPrimaryDisplay().workArea
      });
      await new Promise((done) => setTimeout(done, 150));
    }
    return samples;
  });
  (report.positions ??= []).push({ label, samples: observation });
  for (const sample of observation) assert.deepEqual(sample.bounds, observation[0].bounds, label);
  report.checks.push(label);
  return observation[0].bounds;
}
try {
  await mkdir(evidence, { recursive: true });
  await mkdir(join(root, 'data'), { recursive: true });
  await copyFile('apps/desktop/src/preload.cjs', 'apps/desktop/dist/preload.cjs');
  const port = await allocateLoopbackPort();
  const origin = `http://127.0.0.1:${port}`;
  const config =
    (await readFile('apps/desktop/resources/config.desktop.yaml', 'utf8'))
      .replaceAll('{{port}}', String(port))
      .replaceAll('{{dataRoot}}', JSON.stringify(join(root, 'data')))
      .replace('cookieName: keeco_desktop', 'cookieName: keeco_companion_window_acceptance') +
    '\ndev:\n  ui:\n    upstream: http://127.0.0.1:5173\n';
  await writeFile(join(root, 'data/config.yaml'), config);
  await new Promise((done) => model.listen(0, '127.0.0.1', done));
  const main = await launch();
  const request = async (path, body) => {
    const response =
      body === undefined
        ? await main.context().request.get(origin + path)
        : await main.context().request.post(origin + path, {
            headers: { origin, 'x-keeco-local-bootstrap': '1' },
            data: body
          });
    assert.ok(response.ok(), `${path}: ${response.status()} ${await response.text()}`);
    const json = await response.json();
    return json.data ?? json;
  };
  inspectFailure = async () => {
    const current = await request('/api/v1/personal-companion');
    if (!current.companion) return;
    report.session = await request(`/api/v1/sessions/${current.companion.sessionId}`);
    report.items = await request(`/api/v1/sessions/${current.companion.sessionId}/items?limit=100`);
  };
  // Only the temporary account/database is configured.
  await request('/api/v1/auth/local-default', {});
  const provider = await request('/api/v1/model-providers?scope=own', {
    providerKey: 'companion-fixture',
    name: '隔离验收模型',
    baseUrl: `http://127.0.0.1:${model.address().port}/v1`,
    apiKey: 'fixture-only'
  });
  const entry = await request('/api/v1/models?scope=own', {
    providerId: provider.id,
    modelId: 'companion-fixture',
    upstreamModelId: 'companion-fixture',
    name: '隔离验收模型',
    modelTypes: ['chat'],
    status: 'enabled',
    protocol: 'openai.chat'
  });
  await request('/api/self/v1/models/default', { defaultModelId: entry.id });
  const policy = await request('/api/v1/personal-companion/settings');
  await request('/api/v1/personal-companion/settings', {
    expectedRevision: policy.record.revision,
    settings: {
      ...policy.record.settings,
      enabled: true,
      delegatedTools: ['agenda.events.read', 'agenda.events.create']
    }
  });
  for (let i = 0; i < 80 && !widget; i++) {
    widget = desktop.windows().find((page) => page.url().includes('/companion-widget'));
    if (!widget) await new Promise((done) => setTimeout(done, 250));
  }
  assert.ok(widget, 'native companion window exists');
  widget.setDefaultTimeout(20000);
  await widget.reload();
  await widget.getByRole('button', { name: '展开扣嗒', exact: true }).waitFor();
  await desktop.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().includes('/companion-widget')
    );
    globalThis.companionPositionTrace = [];
    for (const method of ['setBounds', 'setSize', 'setPosition']) {
      const original = window[method].bind(window);
      window[method] = (...args) => {
        globalThis.companionPositionTrace.push({ method, args, stack: new Error().stack });
        return original(...args);
      };
    }
    for (const event of ['will-move', 'move', 'resize'])
      window.on(event, () => {
        globalThis.companionPositionTrace.push({ event, bounds: window.getBounds() });
      });
  });
  const initialBounds = await assertStationary('native_robot_stays_still_when_idle');
  for (let i = 0; i < 3; i++) {
    await widget.evaluate(() => globalThis.keecoHost.controlCompanion({ action: 'expand' }));
    await assertStationary(`native_expanded_stays_still_${i}`);
    await widget.evaluate(() => globalThis.keecoHost.controlCompanion({ action: 'collapse' }));
    assert.deepEqual(await assertStationary(`native_collapsed_stays_still_${i}`), initialBounds);
  }
  await widget.getByRole('button', { name: '展开扣嗒', exact: true }).focus();
  await widget.keyboard.press('ArrowUp');
  const movedBounds = await assertStationary('native_keyboard_move_stays_still');
  assert.equal(movedBounds.y, initialBounds.y - 32);
  await widget.locator('.companion-robot').evaluate((element) => element.blur());
  await widget.screenshot({ path: join(evidence, 'robot.png') });
  assert.equal(
    await widget.evaluate(async () => {
      try {
        await globalThis.keecoHost.getCacheStorage();
        return 'allowed';
      } catch {
        return 'denied';
      }
    }),
    'denied'
  );
  assert.equal(
    await widget.evaluate(async () => {
      try {
        await globalThis.keecoHost.controlCompanion({
          action: 'open',
          route: 'https://example.org'
        });
        return 'allowed';
      } catch {
        return 'denied';
      }
    }),
    'denied'
  );
  report.checks.push('native_widget_rejects_privileged_main_ipc_and_external_routes');
  await widget.getByRole('button', { name: '展开扣嗒', exact: true }).click();
  await widget.locator('.companion-execution-access summary').click();
  await widget.getByRole('button', { name: '允许处理 KeeCo 日程' }).click();
  await widget.getByText('已允许处理 KeeCo 日程', { exact: true }).waitFor();
  await widget.locator('.companion-execution-access summary').click();
  const input = widget.locator('textarea').first();
  await input.waitFor();
  await input.fill('保留浮窗草稿');
  await widget.getByRole('button', { name: '收起扣嗒', exact: true }).click();
  await widget.getByRole('button', { name: '展开扣嗒', exact: true }).click();
  assert.equal(await input.inputValue(), '保留浮窗草稿');
  report.checks.push('collapse_expand_keeps_draft_and_same_session');
  await input.fill(
    '请在 KeeCo 中创建 AOS 中层会议，2026 年 10 月 29 日北京时间 10:00 到 11:00，不发送邀请。'
  );
  await input.press('Enter');
  await widget.getByRole('button', { name: '1 个会话正在执行', exact: true }).waitFor();
  assert.equal(await widget.locator('.companion-robot').getAttribute('data-activity'), 'working');
  await widget.screenshot({ path: join(evidence, 'working.png') });
  report.checks.push('active_session_count_and_working_signal');
  let events = [];
  for (let i = 0; i < 90; i++) {
    const approve = widget
      .getByRole('button', { name: /允许一次|本次允许|批准本次|同意执行/ })
      .first();
    if (await approve.isVisible().catch(() => false)) await approve.click();
    events = (await request('/api/v1/meeting-agenda')).events;
    if (events.some((event) => event.title === 'AOS 中层会议')) break;
    await new Promise((done) => setTimeout(done, 500));
  }
  assert.equal(
    events.filter((event) => event.title === 'AOS 中层会议').length,
    1,
    'calendar write must be backed by owner data'
  );
  report.checks.push('widget_input_native_tool_approval_owned_calendar_receipt');
  const completed = await request('/api/v1/personal-companion');
  let detail;
  for (let i = 0; i < 80; i++) {
    detail = await request(`/api/v1/sessions/${completed.companion.sessionId}`);
    if (!detail.liveRun) break;
    await new Promise((done) => setTimeout(done, 250));
  }
  assert.equal(detail.liveRun, null, 'task must settle after its actual calendar receipt');
  assert.equal(await widget.locator('.sess-timeline-frame').count(), 0);
  assert.equal(await widget.getByText(responseText, { exact: true }).count(), 0);
  report.checks.push('widget_keeps_composer_without_independent_history');
  report.event = events.find((event) => event.title === 'AOS 中层会议');

  await widget.getByText('已连接', { exact: true }).waitFor();
  await widget.screenshot({ path: join(evidence, 'current-task.png') });
  const companion = await request('/api/v1/personal-companion');
  await widget.getByRole('button', { name: '在主应用查看' }).click();
  await main.waitForURL((url) => url.pathname === `/session/${companion.companion.sessionId}`);
  await main.getByText(responseText, { exact: true }).first().waitFor();
  report.checks.push('same_session_result_visible_in_main_application');
  const source = await request('/api/v1/meeting-agenda', {
    action: 'create-source',
    provider: 'feishu',
    label: '隔离提醒日历'
  });
  const nearby = await request('/api/v1/meeting-agenda', {
    action: 'create-event',
    sourceId: source.source.id,
    commandKey: 'kouda-nearby-acceptance',
    event: {
      title: '即将开始的隔离日程',
      startsAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      endsAt: new Date(Date.now() + 40 * 60_000).toISOString()
    }
  });
  await widget.getByRole('button', { name: '查看邻近日程' }).waitFor({ timeout: 45_000 });
  assert.equal(await widget.locator('.companion-robot').getAttribute('data-activity'), 'agenda');
  await widget.getByRole('button', { name: '查看邻近日程' }).click();
  await main.waitForURL(
    (url) => url.pathname === '/session/agenda' && url.searchParams.get('event') === nearby.event.id
  );
  await request('/api/v1/personal-todos', {
    title: '新增隔离待办',
    commandKey: 'kouda-todo-acceptance'
  });
  await widget.locator('.companion-signal-todos[data-new="true"]').waitFor({ timeout: 45_000 });
  await widget.screenshot({ path: join(evidence, 'signals.png') });
  await widget.locator('.companion-signal-todos').click();
  await main.waitForURL(
    (url) => url.pathname === '/' && url.searchParams.get('homeTab') === 'todos'
  );
  await main.getByText('新增隔离待办', { exact: true }).waitFor();
  await widget.evaluate(() =>
    globalThis.keecoHost.controlCompanion({ action: 'quiet', value: true })
  );
  const animations = () =>
    widget.evaluate(() => [
      globalThis.getComputedStyle(globalThis.document.querySelector('.companion-robot-shell'))
        .animationName,
      globalThis.getComputedStyle(
        globalThis.document.querySelector('.companion-robot-antenna'),
        '::before'
      ).animationName,
      globalThis.getComputedStyle(globalThis.document.querySelector('.companion-signal-todos'))
        .animationName
    ]);
  assert.deepEqual(await animations(), ['none', 'none', 'none']);
  await widget.evaluate(() =>
    globalThis.keecoHost.controlCompanion({ action: 'quiet', value: false })
  );
  await widget.emulateMedia({ reducedMotion: 'reduce' });
  assert.deepEqual(await animations(), ['none', 'none', 'none']);
  await widget.emulateMedia({ reducedMotion: 'no-preference' });
  await widget.evaluate(() =>
    globalThis.keecoHost.controlCompanion({ action: 'quiet', value: true })
  );
  report.checks.push('nearby_agenda_new_todo_routes_quiet_and_reduced_motion');
  const lightBackground = await widget
    .locator('.companion-widget-panel')
    .evaluate((element) => globalThis.getComputedStyle(element).backgroundColor);
  await main.goto(origin + '/settings');
  await main.getByRole('button', { name: '暗色', exact: true }).click();
  await widget.waitForFunction(
    (light) =>
      globalThis.getComputedStyle(globalThis.document.querySelector('.companion-widget-panel'))
        .backgroundColor !== light,
    lightBackground
  );
  await widget.screenshot({ path: join(evidence, 'dark.png') });
  await desktop.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().includes('/companion-widget')
    );
    window.setBounds({ ...window.getBounds(), width: 320, height: 480 });
  });
  assert.equal(
    await widget.evaluate(
      () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth
    ),
    true
  );
  assert.equal(await input.isVisible(), true);
  await widget.screenshot({ path: join(evidence, 'narrow.png') });
  report.checks.push('dark_theme_narrow_composer_and_keyboard_move');
  await widget.getByRole('button', { name: '隐藏扣嗒浮窗' }).click();
  assert.deepEqual(await main.evaluate(() => globalThis.keecoHost.getCompanion()), {
    enabled: false,
    quiet: true,
    expanded: false
  });
  await desktop.close();
  desktop = undefined;
  widget = undefined;
  const restarted = await launch();
  assert.deepEqual(await restarted.evaluate(() => globalThis.keecoHost.getCompanion()), {
    enabled: false,
    quiet: true,
    expanded: false
  });
  await restarted.evaluate(() => globalThis.keecoHost.controlCompanion({ action: 'show' }));
  report.checks.push('hide_quiet_persist_after_real_process_restart_and_restore');
  report.passed = true;
} catch (error) {
  report.positionTrace = await desktop
    ?.evaluate(() => globalThis.companionPositionTrace)
    .catch(() => undefined);
  report.failure = error.stack;
  report.modelTrace = modelTrace;
  await inspectFailure?.().catch(() => {});
  if (widget) {
    report.visibleText = (
      await widget
        .locator('body')
        .innerText()
        .catch(() => '')
    ).slice(-8000);
    await widget.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  }
  process.exitCode = 1;
} finally {
  await desktop?.close().catch(() => {});
  await new Promise((done) => model.close(done));
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}

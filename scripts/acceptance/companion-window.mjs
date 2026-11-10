// Real Electron + workspace UI + isolated SQLite, attachments, cookie and profile.
import { desktopOwner } from './desktop-owner.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { _electron } from 'playwright';
import { allocateLoopbackPort } from '../../apps/desktop/dist/config-bootstrap.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-companion-window-'));
const evidence = resolve(process.argv[2] ?? '.local/companion-window');
const report = { passed: false, cleaned: false, isolated: true, realModel: false, checks: [] };
let desktop, widget;
const responseText = '你好，已收到这条隔离验收消息。';
const model = createServer(async (req, res) => {
  for await (const chunk of req) void chunk;
  // Leave a real active task long enough to observe the background indicator.
  await new Promise((done) => setTimeout(done, 12_000));
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.end(
    'data: ' +
      JSON.stringify({
        id: 'fixture-completion',
        choices: [
          { index: 0, delta: { role: 'assistant', content: responseText }, finish_reason: 'stop' }
        ],
        usage: { prompt_tokens: 20, completion_tokens: 20, total_tokens: 40 }
      }) +
      '\n\ndata: [DONE]\n\n'
  );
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
  // Playwright cannot select AppKit menu items. Keep native tracking out of this
  // deterministic IPC/action suite; OS menu appearance needs a separate manual check.
  await desktop.evaluate(({ Menu }) => {
    Menu.prototype.popup = function (options) {
      globalThis.companionAcceptanceMenu = this;
      globalThis.companionAcceptanceMenuActive = true;
      globalThis.companionAcceptanceMenuClosed = () => {
        globalThis.companionAcceptanceMenuActive = false;
        options.callback?.();
      };
    };
  });
  report.nativeMenuDriver = 'controlled-callbacks; OS rendering and mouse selection not verified';
  const main = await desktop.firstWindow();
  await main.waitForURL((url) => url.protocol === 'http:', { timeout: 60000 });
  return main;
}
async function findWidget() {
  for (let i = 0; i < 80; i++) {
    widget = desktop.windows().find((page) => page.url().includes('/companion-widget'));
    if (widget) break;
    await new Promise((done) => setTimeout(done, 250));
  }
  assert.ok(widget);
  widget.setDefaultTimeout(20000);
  await widget.getByRole('button', { name: '打开考拉会话', exact: true }).waitFor();
}
async function bounds() {
  return desktop.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().includes('/companion-widget'))
      .getBounds()
  );
}
async function stationary(label) {
  const initial = await bounds();
  for (let i = 0; i < 5; i++) {
    await new Promise((done) => setTimeout(done, 200));
    assert.deepEqual(await bounds(), initial, label);
  }
  report.checks.push(label);
  return initial;
}
async function nativeMenuReady() {
  for (let i = 0; i < 100; i++) {
    if (
      await desktop.evaluate(
        () =>
          globalThis.companionAcceptanceMenuActive === true &&
          globalThis.companionAcceptanceMenu !== globalThis.companionConsumedMenu
      )
    )
      return;
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error('Native menu did not open');
}
async function nativeMenuAction(id) {
  await nativeMenuReady();
  await desktop.evaluate(({ BrowserWindow }, action) => {
    const menu = globalThis.companionAcceptanceMenu;
    globalThis.companionConsumedMenu = menu;
    const window = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().includes('/companion-widget')
    );
    if (action) {
      const item = menu.getMenuItemById(action);
      if (!item) throw new Error('Missing native menu item: ' + action);
      item.click(item, window, {});
    }
    globalThis.companionAcceptanceMenuClosed();
  }, id);
}
async function noPanel() {
  assert.equal(
    await widget.locator('textarea, .companion-widget-panel, .companion-execution-access').count(),
    0
  );
  assert.equal((await bounds()).height, 156);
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
            headers: { origin },
            data: body
          });
    assert.ok(response.ok(), `${path}: ${response.status()} ${await response.text()}`);
    const json = await response.json();
    return json.data ?? json;
  };
  await desktopOwner(main, origin, 'keeco_companion_window_acceptance');
  await request('/api/v1/running-agents?includeNative=0');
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
  // Reload after fixture setup so onboarding does not retain the pre-setup model cache.
  await main.goto(origin);
  await findWidget();
  await widget.reload();
  await widget.getByRole('button', { name: '打开考拉会话', exact: true }).waitFor();
  await noPanel();
  assert.equal(
    (await request('/api/v1/personal-companion')).companion,
    null,
    'passive widget must not create a conversation'
  );
  report.checks.push('compact_widget_without_composer_or_passive_session_creation');
  const mascot = widget.getByRole('button', { name: '打开考拉会话', exact: true });
  const card = widget.locator('.companion-signals');
  await widget.mouse.move(-10, -10);
  assert.equal(await card.isVisible(), false);
  await widget.screenshot({ path: join(evidence, 'idle-hidden.png') });
  await mascot.hover();
  assert.equal(await card.isVisible(), true);
  await card.hover();
  assert.equal(await card.isVisible(), true, 'status remains clickable while crossing from koala');
  await widget.screenshot({ path: join(evidence, 'hover-status.png') });
  await widget.mouse.move(-10, -10);
  assert.equal(await card.isVisible(), false);
  await mascot.focus();
  await widget.keyboard.press('Tab');
  assert.equal(await card.isVisible(), true);
  await widget.keyboard.press('Escape');
  assert.equal(await card.isVisible(), false);
  report.checks.push('status_hidden_until_hover_or_keyboard_and_crossing_keeps_actions');
  await desktop.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().includes('/companion-widget'))
      .focus();
  });
  await mascot.click({ button: 'right' });
  await nativeMenuReady();
  assert.equal(await card.isVisible(), false);
  assert.equal((await request('/api/v1/personal-companion')).companion, null);
  assert.equal(await widget.getByRole('menu').count(), 0, 'menu must not be inside the renderer');
  report.nativeMenu = await desktop.evaluate(() =>
    globalThis.companionAcceptanceMenu.items.map((item) => ({ id: item.id, label: item.label }))
  );
  await nativeMenuAction('quiet-on');
  await widget.waitForFunction(
    () =>
      globalThis.document.querySelector('.companion-widget')?.getAttribute('data-quiet') === 'true',
    undefined,
    { polling: 100 }
  );
  await mascot.click({ button: 'right' });
  await nativeMenuAction('quiet-off');
  await widget.waitForFunction(
    () =>
      globalThis.document.querySelector('.companion-widget')?.getAttribute('data-quiet') ===
      'false',
    undefined,
    { polling: 100 }
  );
  await mascot.focus();
  await widget.keyboard.press('Shift+F10');
  await nativeMenuReady();
  await nativeMenuAction(null);
  await widget.waitForFunction(
    () =>
      globalThis.document.querySelector('.companion-character')?.getAttribute('aria-expanded') ===
      'false',
    undefined,
    { polling: 100 }
  );
  assert.equal(await mascot.evaluate((e) => e === globalThis.document.activeElement), true);
  await mascot.click({ button: 'right' });
  await nativeMenuAction('settings');
  await main.waitForURL((url) => url.pathname === '/settings/companion');
  report.checks.push('native_context_menu_quiet_settings_keyboard_and_dismissal');
  const initial = await stationary('idle_window_position_stable');
  await widget.mouse.move(5, 150);
  const frames = [];
  for (let i = 0; i < 4; i++) {
    frames.push(
      await widget
        .locator('.companion-character')
        .screenshot({ path: join(evidence, `idle-${i}.png`), animations: 'allow' })
    );
    await new Promise((done) => setTimeout(done, 350));
  }
  assert.ok(frames.some((frame) => !frame.equals(frames[0])));
  report.checks.push('idle_rendered_motion_without_task');
  const character = await widget.locator('.companion-character').boundingBox();
  const beforeDrag = main.url();
  await widget.mouse.move(character.x + character.width / 2, character.y + 40);
  await widget.mouse.down();
  await widget.mouse.move(character.x + character.width / 2 - 80, character.y + 10);
  await widget.mouse.up();
  const dragged = await stationary('head_drag_keeps_drop_position');
  assert.ok(dragged.x < initial.x - 40 && dragged.y < initial.y);
  assert.equal(main.url(), beforeDrag, 'drag must not open the conversation');
  await noPanel();
  await widget.getByRole('button', { name: '打开考拉会话' }).focus();
  await widget.keyboard.press('ArrowUp');
  // The native command crosses IPC before the final bounds are observable.
  for (let attempt = 0; attempt < 40 && (await bounds()).y !== dragged.y - 32; attempt++)
    await new Promise((done) => setTimeout(done, 50));
  const moved = await stationary('keyboard_move_position_stable');
  assert.equal(moved.y, dragged.y - 32);
  await widget.keyboard.press('Enter');
  await main.waitForURL((url) => /^\/session\/[0-9a-f-]{36}$/.test(url.pathname));
  const sessionId = (await request('/api/v1/personal-companion')).companion.sessionId;
  assert.equal(new URL(main.url()).pathname, `/session/${sessionId}`);
  await noPanel();
  await widget.getByRole('button', { name: '打开考拉会话' }).click();
  await main.waitForURL((url) => url.pathname === `/session/${sessionId}`);
  await stationary('opening_conversation_does_not_resize_widget');
  assert.equal(new URL(main.url()).pathname, `/session/${sessionId}`);
  assert.equal((await request('/api/v1/personal-companion')).companion.sessionId, sessionId);
  report.checks.push('click_and_keyboard_open_same_main_conversation_without_panel');
  for (const command of [{ action: 'expand' }, { action: 'open', route: 'https://example.org' }]) {
    assert.equal(
      await widget.evaluate(async (value) => {
        try {
          await globalThis.keecoHost.controlCompanion(value);
          return 'allowed';
        } catch {
          return 'denied';
        }
      }, command),
      'denied'
    );
  }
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
  report.checks.push('no_expansion_command_external_route_or_privileged_ipc');
  const input = main.locator('textarea:visible').first();
  await input.fill('你好');
  await input.press('Enter');
  await mascot.hover();
  await widget.getByRole('button', { name: '1 个会话正在执行', exact: true }).waitFor();
  await widget.mouse.move(5, 150);
  assert.equal(
    await widget
      .locator('.companion-avatar')
      .evaluate((e) => globalThis.getComputedStyle(e).animationName),
    'companion-koala-breathe'
  );
  await widget.screenshot({ path: join(evidence, 'working.png') });
  await main.getByText(responseText, { exact: true }).first().waitFor({ timeout: 60000 });
  await widget.waitForFunction(
    () =>
      globalThis.document.querySelector('.companion-character')?.getAttribute('data-working') ===
      'false',
    undefined,
    { polling: 100, timeout: 20000 }
  );
  report.checks.push('main_task_drives_widget_execution_and_settlement');
  // Protocol fixture only: real cross-window BroadcastChannel + native route return.
  // Actual PCM recording and transport recovery are covered by meeting-duplex.mjs.
  const meetingPath = `/api/v1/sessions/${sessionId}/meeting`;
  const meetingRecord = (await request(meetingPath, { action: 'start' })).meeting;
  await request(meetingPath, { action: 'state', status: 'paused', durationMs: 0 });
  const identity = await request('/api/v1/me');
  await main.evaluate(
    async ({ actor, sessionId, captureId }) => {
      const { publishCompanionMeetings } = await import('/app/companion/meetingActivity.ts');
      globalThis.meetingFixture = { sessionId, captureId, state: 'recording' };
      globalThis.meetingPublisher = publishCompanionMeetings(actor, () => [
        globalThis.meetingFixture
      ]);
    },
    {
      actor: `${identity.accountId}:${identity.tenantId}:${identity.id}`,
      sessionId,
      captureId: meetingRecord.captureId
    }
  );
  await desktop.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((w) => !w.webContents.getURL().includes('/companion-widget'))
      .hide();
  });
  await mascot.hover();
  await widget.getByRole('button', { name: '会议录音中', exact: true }).waitFor();
  assert.equal(await mascot.getAttribute('data-working'), 'true');
  await widget.screenshot({ path: join(evidence, 'meeting-background.png') });
  await widget.getByRole('button', { name: '会议录音中', exact: true }).click();
  await main.waitForURL(
    (url) => url.pathname === `/session/${sessionId}` && url.searchParams.get('meeting') === '1'
  );
  await main.evaluate(() => {
    globalThis.meetingFixture.state = 'interrupted';
    globalThis.meetingPublisher.update();
  });
  await mascot.hover();
  await widget.getByRole('button', { name: '会议录音已中断', exact: true }).waitFor();
  assert.equal(await mascot.getAttribute('data-meeting-attention'), 'true');
  await widget.screenshot({ path: join(evidence, 'meeting-interrupted.png') });
  await main.evaluate(() => globalThis.meetingPublisher.close());
  await widget
    .getByRole('button', { name: '会议录音已中断', exact: true })
    .waitFor({ state: 'hidden' });
  report.checks.push(
    'meeting_observation_fixture_crosses_native_windows_and_returns_original_session'
  );
  const source = await request('/api/v1/meeting-agenda', {
    action: 'create-source',
    provider: 'feishu',
    label: '隔离提醒日历'
  });
  const nearby = await request('/api/v1/meeting-agenda', {
    action: 'create-event',
    sourceId: source.source.id,
    commandKey: 'koala-nearby-acceptance',
    event: {
      title: '即将开始的隔离日程',
      startsAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      endsAt: new Date(Date.now() + 40 * 60_000).toISOString()
    }
  });
  await request('/api/v1/personal-todos', {
    title: '新增隔离待办',
    commandKey: 'koala-todo-acceptance'
  });
  await mascot.hover();
  await widget.getByRole('button', { name: '查看邻近日程' }).waitFor({ timeout: 45000 });
  await widget.locator('.companion-signal-todos[data-new="true"]').waitFor({ timeout: 45000 });
  await widget.screenshot({ path: join(evidence, 'signals.png') });
  await widget.getByRole('button', { name: '查看邻近日程' }).click();
  await main.waitForURL(
    (url) => url.pathname === '/session/agenda' && url.searchParams.get('event') === nearby.event.id
  );
  await mascot.hover();
  await widget.locator('.companion-signal-todos').click();
  await main.waitForURL(
    (url) => url.pathname === '/' && url.searchParams.get('homeTab') === 'todos'
  );
  await main.getByText('新增隔离待办', { exact: true }).waitFor();
  assert.equal(await widget.locator('.companion-signal-todos').getAttribute('data-new'), 'false');
  report.checks.push('agenda_and_todo_open_relevant_main_content');
  const animations = () =>
    widget.evaluate(() => [
      globalThis.getComputedStyle(globalThis.document.querySelector('.companion-avatar'))
        .animationName,
      globalThis.getComputedStyle(globalThis.document.querySelector('.companion-ear-light-right'))
        .animationName
    ]);
  await widget.evaluate(() =>
    globalThis.keecoHost.controlCompanion({ action: 'quiet', value: true })
  );
  assert.deepEqual(await animations(), ['none', 'none']);
  await widget.evaluate(() =>
    globalThis.keecoHost.controlCompanion({ action: 'quiet', value: false })
  );
  await widget.emulateMedia({ reducedMotion: 'reduce' });
  assert.deepEqual(await animations(), ['none', 'none']);
  await widget.emulateMedia({ reducedMotion: 'no-preference' });
  report.checks.push('quiet_and_reduced_motion_stop_animations');
  await desktop.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().includes('/companion-widget')
    );
    w.setBounds({ ...w.getBounds(), width: 320 });
  });
  assert.equal(
    await widget.evaluate(
      () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth
    ),
    true
  );
  await widget.screenshot({ path: join(evidence, 'narrow.png') });
  await widget.evaluate(() =>
    globalThis.keecoHost.controlCompanion({ action: 'quiet', value: true })
  );
  await mascot.click({ button: 'right' });
  await nativeMenuAction('hide');
  await widget.waitForFunction(
    () =>
      globalThis.document.querySelector('.companion-character')?.getAttribute('aria-expanded') ===
      'false',
    undefined,
    { polling: 100 }
  );
  assert.equal(
    await desktop.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL().includes('/companion-widget'))
        .isVisible()
    ),
    false
  );
  await desktop.close();
  desktop = undefined;
  widget = undefined;
  const restarted = await launch();
  assert.deepEqual(await restarted.evaluate(() => globalThis.keecoHost.getCompanion()), {
    enabled: false,
    quiet: true
  });
  await restarted.evaluate(() => globalThis.keecoHost.controlCompanion({ action: 'show' }));
  await findWidget();
  assert.deepEqual(await stationary('drop_position_restored_after_restart'), moved);
  await noPanel();
  report.checks.push('narrow_layout_hide_quiet_persistence_and_restore');
  report.passed = true;
} catch (error) {
  report.failure = error.stack;
  if (widget) {
    report.visibleText = await widget
      .locator('body')
      .innerText()
      .catch(() => '');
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

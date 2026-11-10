/* global document, innerWidth, innerHeight, getComputedStyle -- Evaluated only inside Playwright browser callbacks. */
// Temporary personal-local SQLite, attachments, cookie and browser; never daily user data.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-home-dashboard-'));
const evidence = resolve('.local/home-dashboard');
await mkdir(evidence, { recursive: true });
const socket = createServer();
await new Promise((done) => socket.listen(0, '127.0.0.1', done));
const port = socket.address().port;
await new Promise((done) => socket.close(done));
const origin = `http://127.0.0.1:${port}`,
  key = randomBytes(32);
const config = configSchema.parse({
  server: { port },
  identity: {
    mode: 'local-default',
    localOrigin: origin,
    cookieName: `home_review_${randomBytes(6).toString('hex')}`
  },
  personal: { dataRoot: join(root, 'owner') },
  artifacts: { directory: join(root, 'attachments') },
  dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
  logging: { level: 'error' }
});
const options = {
  admissionRuns: true,
  hostKey: {
    id: 'home-review',
    state: async () => 'available',
    current: async () => ({ keyId: 'home-review', key }),
    historical: async () => null,
    close: async () => {}
  }
};
let host, browser, page;
const report = {
  isolated: true,
  realModel: false,
  passed: false,
  cleaned: false,
  checks: [],
  errors: []
};
try {
  host = await startPersonalLocal(config, options);
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    hasTouch: true
  });
  const boot = await context.request.post(origin + '/api/v1/auth/local-default', {
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(boot.status(), 200);
  const api = async (path, data) => {
    const response =
      data === undefined
        ? await context.request.get(origin + path)
        : await context.request.post(origin + path, { headers: { origin }, data });
    assert.equal(response.status(), 200, `${path}: ${await response.text()}`);
    return response.json();
  };
  // Deterministic empty-state presentation; native live observation has separate acceptance.
  await context.route('**/api/v1/running-agents', (route) =>
    route.fulfill({
      json: { observedAt: new Date().toISOString(), agents: [], originalApps: [] }
    })
  );
  page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (error) => report.errors.push(String(error)));
  await page.goto(origin);
  const home = page.getByRole('region', { name: '首页', exact: true });
  await home.getByRole('button', { name: '新增待办', exact: true }).waitFor();
  await page.waitForFunction(() => !document.querySelector('.workspace-home [role=status]'));
  assert.equal(await home.getByRole('heading', { name: /^(日程|待办|运行中|项目)$/ }).count(), 0);
  await home.getByRole('region', { name: '日历', exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, 'empty.png') });
  report.checks.push('empty sections hidden; desktop calendar and existing composer available');
  await home.getByRole('button', { name: '新增待办', exact: true }).click();
  const taskInput = home.getByRole('textbox', { name: '新增待办', exact: true });
  await taskInput.fill('准备下周会议资料');
  let failSave = true;
  await context.route('**/api/v1/personal-todos', async (route) => {
    if (failSave && route.request().method() === 'POST')
      return route.fulfill({
        status: 503,
        json: { error: { code: 'test_failure', message: '临时保存失败' } }
      });
    return route.continue();
  });
  await taskInput.press('Enter');
  await home.getByRole('alert').filter({ hasText: '临时保存失败' }).waitFor();
  assert.equal(await taskInput.inputValue(), '准备下周会议资料');
  failSave = false;
  await taskInput.press('Enter');
  await home.getByRole('checkbox', { name: '准备下周会议资料' }).waitFor();
  await page.reload();
  await home.getByRole('checkbox', { name: '准备下周会议资料' }).waitFor();
  await home.getByRole('checkbox', { name: '准备下周会议资料' }).click();
  await home.locator('summary').filter({ hasText: '已完成' }).click();
  assert.equal(await home.getByRole('checkbox', { name: '准备下周会议资料' }).isChecked(), true);
  await home.getByRole('checkbox', { name: '准备下周会议资料' }).click();
  await home.getByRole('list', { name: '手动待办' }).getByText('准备下周会议资料').waitFor();
  report.checks.push(
    'keyboard create, failure retains draft, reload persists, complete and restore'
  );
  const me = await api('/api/v1/me');
  const source = (
    await api('/api/v1/meeting-agenda', {
      action: 'create-source',
      provider: 'feishu',
      label: '会议安排'
    })
  ).source;
  const startsAt = new Date(Date.now() + 3600000).toISOString(),
    endsAt = new Date(Date.now() + 7200000).toISOString();
  const event = (
    await api('/api/v1/meeting-agenda', {
      action: 'import',
      sourceId: source.id,
      event: {
        externalId: 'home-dashboard-event',
        title: '产品进展讨论',
        startsAt,
        endsAt,
        revisionAt: new Date().toISOString()
      }
    })
  ).event;
  const id = newEntityId(),
    question = newEntityId();
  const store = host.runtime.context.personalLocalSessions.store;
  await store.createSession({
    tenantId: me.tenantId,
    sessionId: id,
    workspaceId: config.runtime.workspaceId,
    ownerType: 'human',
    ownerId: me.id,
    title: '确认本周安排',
    now: new Date()
  });
  await store.foldItemEvent({ tenantId: me.tenantId }, id, {
    itemId: question,
    kind: 'question',
    parentItemId: null,
    audience: 'members',
    throughSeq: 1,
    payload: { question: '请确认评审时间', status: 'open', blocking: 'session' },
    now: new Date()
  });
  await page.reload();
  await home.getByRole('link', { name: /产品进展讨论/ }).waitFor();
  await home.getByRole('link', { name: /请确认评审时间/ }).waitFor();
  assert.match(
    await home.getByRole('link', { name: /请确认评审时间/ }).getAttribute('href'),
    new RegExp(`highlightItem=${question}`)
  );
  const markedDay = home
    .getByRole('region', { name: '日历' })
    .getByRole('button', { name: /1 项日程/ })
    .first();
  await markedDay.click();
  await home.getByRole('link', { name: /产品进展讨论/ }).waitFor();
  await markedDay.press('ArrowRight');
  assert.notEqual(await markedDay.evaluate((el) => document.activeElement === el), true);
  await home
    .getByRole('region', { name: '日历' })
    .getByRole('button', { name: '全部日程' })
    .click();
  await page.screenshot({ path: join(evidence, 'cards-desktop.png') });
  await home.getByRole('link', { name: /产品进展讨论/ }).click();
  await page.waitForURL((url) => url.searchParams.get('agendaEvent') === event.id);
  await page.getByRole('dialog', { name: '产品进展讨论' }).waitFor();
  report.checks.push(
    'real agenda marked on calendar, keyboard selection, event opens original detail'
  );
  await page.goto(origin + '/settings?section=appearance');
  await page.getByRole('combobox', { name: '首页布局' }).click();
  await page.getByRole('option', { name: '列表', exact: true }).click();
  await page.goto(origin);
  await page.locator('.home-display-list').waitFor();
  await page.reload();
  await page.locator('.home-display-list').waitFor();
  await page.screenshot({ path: join(evidence, 'list-desktop.png') });
  report.checks.push('settings choice is consumed on home and persists after reload');
  await page.goto(origin + '/settings?section=appearance');
  await page.locator('.keeco-appearance-theme-card.is-dark').click();
  await page.goto(origin);
  await page.locator('.theme-dark .workspace-home').waitFor();
  await home.getByRole('link', { name: /产品进展讨论/ }).waitFor();
  await page.screenshot({ path: join(evidence, 'dark-desktop.png') });
  await page.goto(origin + '/settings?section=appearance');
  await page.locator('.keeco-appearance-theme-card.is-light').click();
  await page.goto(origin);
  await page.locator('.theme-light .workspace-home').waitFor();
  report.checks.push('home content renders with both saved light and dark appearance');

  // Run-display presentation only: ledger filtering is covered separately by store tests.
  await context.route('**/api/v1/running-agents', (route) =>
    route.fulfill({
      json: {
        observedAt: new Date().toISOString(),
        originalApps: [
          { provider: 'codex', state: 'unavailable' },
          { provider: 'claude-code', state: 'ready', coverage: 'local-sessions' }
        ],
        agents: [
          {
            key: 'keeco',
            name: 'KeeCo',
            taskCount: 1,
            scope: 'keeco',
            sessions: [{ sessionId: id, title: '确认本周安排', taskCount: 1 }]
          },
          {
            key: 'codex',
            name: 'Codex',
            taskCount: 3,
            scope: 'keeco',
            sessions: [{ sessionId: id, title: '确认本周安排', taskCount: 3 }]
          },
          {
            key: 'claude-code',
            name: 'Claude Code',
            taskCount: 1,
            scope: 'local',
            sessions: [{ nativeRef: 'original-task', title: '原应用中的任务', taskCount: 1 }]
          }
        ]
      }
    })
  );
  await page.reload();
  const agent = home.getByRole('region', { name: '运行中' });
  const codex = agent.getByRole('button', { name: 'Codex，3 项执行任务' });
  await codex.hover();
  const popover = page.getByRole('dialog', { name: 'Codex的执行任务' });
  const taskLink = popover.getByRole('link', { name: /确认本周安排/ });
  await taskLink.waitFor();
  assert.equal(await taskLink.getAttribute('href'), `/session/${id}`);
  await taskLink.hover();
  await page.screenshot({ path: join(evidence, 'agents-hover.png') });
  await taskLink.click();
  await page.waitForURL(origin + '/session/' + id);
  await page.goto(origin);
  const taskButton = home.getByRole('button', { name: 'Codex，3 项执行任务' });
  await taskButton.focus();
  await taskButton.press('ArrowDown');
  await page.waitForFunction(() => document.activeElement?.closest('.home-agent-session-list'));
  await page.keyboard.press('Escape');
  assert.equal(await taskButton.evaluate((el) => document.activeElement === el), true);
  report.checks.push(
    'agent task counts, pointer hover, task navigation, keyboard focus and Escape (presentation fixture)'
  );
  await context.route('**/api/v1/running-agents/open', (route) => {
    assert.deepEqual(route.request().postDataJSON(), {
      provider: 'claude-code',
      nativeRef: 'original-task'
    });
    return route.fulfill({ json: { sessionId: id } });
  });
  const claude = home.getByRole('button', { name: 'Claude Code，1 项执行任务' });
  await claude.hover();
  await page
    .getByRole('dialog', { name: 'Claude Code的执行任务' })
    .getByRole('button', { name: /原应用中的任务/ })
    .click();
  await page.waitForURL(origin + '/session/' + id);
  await context.route(`**/api/v1/sessions/${id}*`, async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.session.nativeHistory = { state: 'unsupported', messages: [], truncated: false };
    return route.fulfill({ response, json: data });
  });
  await page.reload();
  await page.getByText('暂不支持读取原应用会话记录', { exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, 'native-history-unsupported.png') });
  await page.setViewportSize({ width: 320, height: 844 });
  await page.getByText('暂不支持读取原应用会话记录', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const notice = page.getByText('暂不支持读取原应用会话记录', { exact: true });
  const noticeBox = await notice.boundingBox();
  assert.ok(
    noticeBox && noticeBox.width > 200 && noticeBox.height < 90,
    'history status stays readable on narrow screens'
  );
  await page.screenshot({ path: join(evidence, 'native-history-unsupported-mobile.png') });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await context.unroute(`**/api/v1/sessions/${id}*`);
  await page.goto(origin);
  report.checks.push(
    'original-app task resolves on click; unsupported history stays explicit on desktop and 320px (presentation fixtures)'
  );
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await home.getByRole('button', { name: '新增待办', exact: true }).waitFor();
    await page.locator('.workspace-home-compact').waitFor();
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth, {
      timeout: 3000
    });
    assert.equal(await home.getByRole('region', { name: '日历' }).count(), 0);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true
    );
    const mobileAgent = home.getByRole('button', { name: 'Codex，3 项执行任务' });
    await mobileAgent.tap();
    await page.getByRole('dialog', { name: 'Codex的执行任务' }).getByRole('link').waitFor();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true
    );
    await page.waitForFunction(() => {
      const panel = document.querySelector('.home-agent-popover[role="dialog"]');
      const popup = panel?.closest('.ant-popover');
      if (!panel || !popup) return false;
      const rect = panel.getBoundingClientRect();
      return (
        rect.left >= 0 &&
        rect.right <= innerWidth &&
        rect.top >= 0 &&
        rect.bottom <= innerHeight &&
        getComputedStyle(popup).opacity === '1'
      );
    });
    await page.screenshot({ path: join(evidence, `mobile-${width}.png`), animations: 'disabled' });
    assert.equal(await page.getByRole('dialog', { name: 'Codex的执行任务' }).isVisible(), true);
    await mobileAgent.press('Escape');
    await page.mouse.move(0, 0);
    await page.getByRole('dialog', { name: 'Codex的执行任务' }).waitFor({ state: 'hidden' });
  }
  report.checks.push('390px and 320px use shared content without horizontal overflow');
  await host.close();
  host = await startPersonalLocal(config, options);
  const persisted = await api('/api/v1/personal-todos');
  assert.equal(persisted.todos[0].title, '准备下周会议资料');
  assert.equal(persisted.todos[0].completed, false);
  report.checks.push('host restart preserves personal task and completion state');
  assert.deepEqual(report.errors, []);
  report.passed = true;
} catch (error) {
  report.failure = String(error.stack ?? error);
  process.exitCode = 1;
  if (page) await page.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

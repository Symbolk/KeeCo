// UI and real persistence only; no model calls or model substitutes.
/* global document, window, Event, innerWidth, localStorage, StorageEvent */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { newEntityId } from '@keeco/ids';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const evidence = resolve('.local/home-layout');
await mkdir(evidence, { recursive: true });
// Keep shutdown supervision outside the host event loop: a synchronous disposer
// must not prevent removal of this run's isolated database and attachments.
if (!process.env.KEECO_HOME_LAYOUT_CHILD) {
  const child = fork(fileURLToPath(import.meta.url), [], {
    env: { ...process.env, KEECO_HOME_LAYOUT_CHILD: '1' },
    stdio: ['inherit', 'inherit', 'inherit', 'ipc']
  });
  let finished, teardownTimer;
  child.on('message', (message) => {
    finished = message;
    teardownTimer = setTimeout(() => child.kill('SIGTERM'), 10000);
  });
  const outcome = await new Promise((done) =>
    child.once('exit', (code, signal) => done({ code, signal }))
  );
  clearTimeout(teardownTimer);
  if (!finished) throw new Error('UI acceptance exited before reporting its result');
  await rm(finished.root, { recursive: true, force: true });
  finished.report.cleaned = true;
  if (outcome.signal) finished.report.shutdownForced = outcome.signal;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(finished.report, null, 2));
  console.log(JSON.stringify(finished.report));
  process.exit(finished.report.passed ? 0 : 1);
}
const root = await mkdtemp(join(tmpdir(), 'keeco-home-layout-'));
let host, browser, page;
const report = { passed: false, cleaned: false, modelCalls: false, checks: [], pageErrors: [] };
try {
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`,
    key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `home_layout_${process.pid}`
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'home-layout',
        state: async () => 'available',
        current: async () => ({ keyId: 'home-layout', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const boot = await context.request.post(origin + '/api/v1/auth/local-default', {
    headers: { origin, 'x-keeco-local-bootstrap': '1' },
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
  page = await context.newPage();
  page.setDefaultTimeout(25000);
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.goto(origin);
  await page.getByRole('dialog').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  const home = page.locator('.workspace-home');
  await home.getByText('暂时没有需要你处理的事项').waitFor();
  await home.getByRole('button', { name: '连接日历', exact: true }).waitFor();
  assert.equal(await home.getByRole('heading', { name: '首页', exact: true }).count(), 0);
  await page.screenshot({ animations: 'disabled', path: join(evidence, 'empty.png') });
  const composer = home
    .locator('.agent-home-composer [contenteditable=true], .agent-home-composer textarea')
    .first();
  await composer.fill('保留这段未发送的草稿');
  await home.getByRole('button', { name: '新建', exact: true }).click();
  await page.getByRole('menuitem', { name: '新增待办' }).click();
  const input = home.getByRole('textbox', { name: '新增待办' });
  await input.fill('复核产品评审资料');
  await input.press('Enter');
  await home.getByRole('checkbox', { name: '复核产品评审资料', exact: true }).waitFor();
  assert.equal((await api('/api/v1/personal-todos')).todos[0].title, '复核产品评审资料');
  assert.equal(
    await home
      .getByRole('button', { name: '新建', exact: true })
      .evaluate((el) => el === document.activeElement),
    true
  );
  const { source } = await api('/api/v1/meeting-agenda', {
    action: 'create-source',
    provider: 'feishu',
    label: '隔离日历'
  });
  const start = new Date();
  start.setDate(start.getDate() + 1);
  start.setHours(10, 0, 0, 0);
  const { event } = await api('/api/v1/meeting-agenda', {
    action: 'import',
    sourceId: source.id,
    event: {
      externalId: 'layout-review',
      title: '产品方案评审',
      startsAt: start.toISOString(),
      endsAt: new Date(start.getTime() + 3600000).toISOString(),
      revisionAt: new Date().toISOString()
    }
  });
  await page.evaluate(() => window.dispatchEvent(new Event('keeco-projects-changed')));
  await page.getByRole('article', { name: '产品方案评审' }).waitFor();
  const date = home.getByRole('button', { name: /，1 项日程/ });
  await date.click();
  await page.waitForFunction(() => document.querySelector('.home-week-days [aria-pressed="true"]'));
  assert.equal(await date.getAttribute('aria-pressed'), 'true');
  await date.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await date.evaluate((el) => el.nextElementSibling === document.activeElement), true);
  await home.getByRole('checkbox', { name: '复核产品评审资料', exact: true }).click();
  await home
    .getByRole('checkbox', { name: '复核产品评审资料', exact: true })
    .waitFor({ state: 'hidden' });
  await home.getByRole('checkbox', { name: '显示已完成' }).click();
  await page.waitForURL('**homeDone=1');
  await home.getByRole('checkbox', { name: '复核产品评审资料', exact: true }).click();
  await page.waitForFunction(() =>
    document.querySelector('#home-attention-heading')?.textContent?.includes('1')
  );
  await home.getByRole('checkbox', { name: '显示已完成' }).click();
  await page.waitForFunction(() => !new URL(window.location.href).searchParams.has('homeDone'));
  await page.screenshot({ animations: 'disabled', path: join(evidence, 'desktop.png') });
  assert.equal(
    await composer.inputValue().catch(() => composer.textContent()),
    '保留这段未发送的草稿'
  );
  await home.getByRole('link', { name: '产品方案评审', exact: true }).click();
  await page.waitForURL(`**agendaEvent=${event.id}`);
  await page.getByRole('dialog', { name: '产品方案评审' }).waitFor();
  await page.keyboard.press('Escape');
  await page.goBack();
  await home.waitFor();
  await page.waitForFunction(() => document.querySelector('.home-week-days [aria-pressed="true"]'));
  assert.equal(await date.getAttribute('aria-pressed'), 'true');
  assert.equal(
    await composer.inputValue().catch(() => composer.textContent()),
    '保留这段未发送的草稿'
  );
  report.checks.push(
    'real todo save, complete and restore; independent date selection; keyboard date navigation; details return preserves date and draft'
  );
  // Persisted UI fixtures exercise projection reads only; they do not impersonate model calls.
  const me = await api('/api/v1/me');
  const { project } = await api('/api/v1/projects', {
    name: '产品工作',
    description: '',
    commandKey: 'home-layout-project'
  });
  const store = host.runtime.context.personalLocalSessions.store;
  const names = [
    '日程助手',
    '产品方案评审',
    '接口数据整理',
    '模型评测',
    '项目周例会',
    '市场调研',
    '团队协作',
    '开发者平台规划',
    '需求讨论',
    '版本发布',
    '客户反馈',
    '文档整理'
  ];
  for (const [index, title] of names.entries()) {
    const sessionId = newEntityId();
    await store.createSession({
      tenantId: me.tenantId,
      sessionId,
      workspaceId: 'default',
      ownerType: 'human',
      ownerId: me.id,
      title,
      now: new Date()
    });
    const detail = await api('/api/v1/sessions/' + sessionId);
    await api('/api/v1/sessions/' + sessionId + '/project', {
      projectId: project.id,
      expectedRevision: detail.session.revision
    });
    if (index < 3) {
      const approval = { status: 'pending', requestDigest: 'sha256:ui-only' };
      const payload =
        index === 2
          ? {
              questionId: newEntityId(),
              question: '这份报告发给谁？',
              status: 'open',
              reason: '请确认收件人',
              blocking: 'session'
            }
          : {
              tool: index === 0 ? 'agenda.events.read' : 'agenda.events.create',
              status: 'intended',
              runId: newEntityId(),
              callId: newEntityId(),
              approval,
              input:
                index === 0
                  ? {
                      from: start.toISOString(),
                      to: new Date(start.getTime() + 86400000).toISOString()
                    }
                  : {
                      title: '产品方案评审会',
                      startsAt: start.toISOString(),
                      endsAt: new Date(start.getTime() + 3600000).toISOString(),
                      text: '下周请研发、设计一起评审新的产品方案。'
                    }
            };
      await store.foldItemEvent({ tenantId: me.tenantId }, sessionId, {
        itemId: newEntityId(),
        kind: index === 2 ? 'question' : 'call',
        parentItemId: null,
        audience: 'members',
        throughSeq: 1,
        payload,
        now: new Date()
      });
    }
  }
  await page.evaluate(() => window.dispatchEvent(new Event('keeco-projects-changed')));
  await home.getByRole('article', { name: '这份报告发给谁？' }).waitFor();
  await home.getByText(/已处理 12\/12 条/).waitFor();
  const recordsTrigger = home.getByRole('button', { name: '查看进度' });
  await recordsTrigger.click();
  const records = page.getByRole('dialog', { name: '处理记录' });
  await records.getByRole('progressbar', { name: '会话整理进度' }).waitFor();
  assert.equal(await records.locator('.home-scan-list > li').count(), 12);
  await page.waitForFunction(() => {
    const dialog = document.querySelector('[role=dialog][aria-labelledby]');
    if (!dialog) return false;
    const box = dialog.getBoundingClientRect();
    return box.width > 400 && box.right <= innerWidth + 1;
  });
  await page.screenshot({ path: join(evidence, 'records.png') });
  await page.keyboard.press('Escape');
  await records.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '搜索会话', exact: true }).click();
  const search = page.getByRole('dialog', { name: '搜索会话' });
  await search.waitFor();
  await page.keyboard.press('Escape');
  await search.waitFor({ state: 'hidden' });
  const footerBox = await home.locator('.workspace-home-composer').boundingBox();
  const gridBox = await home.locator('.home-dashboard-grid').boundingBox();
  const leftBox = await home.locator('.home-main-column').boundingBox();
  const rightBox = await home.locator('.home-attention').boundingBox();
  assert.ok(footerBox.width <= 900.5);
  assert.ok(Math.abs(footerBox.x + footerBox.width / 2 - (gridBox.x + gridBox.width / 2)) < 1);
  assert.ok(Math.abs(leftBox.y + leftBox.height - rightBox.y - rightBox.height) < 1);
  assert.ok(footerBox.y >= gridBox.y + gridBox.height);
  await page.screenshot({ animations: 'disabled', path: join(evidence, 'populated.png') });
  report.checks.push(
    '12 persisted sessions read into actual per-session progress; pending projection cards; sidebar search and grouped sessions'
  );
  for (const width of [1200, 1000]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true
    );
    await home
      .getByRole('checkbox', { name: '复核产品评审资料', exact: true })
      .scrollIntoViewIfNeeded();
    await composer.scrollIntoViewIfNeeded();
    assert.equal(
      await composer.inputValue().catch(() => composer.textContent()),
      '保留这段未发送的草稿'
    );
    await page.screenshot({ animations: 'disabled', path: join(evidence, `width-${width}.png`) });
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.evaluate(() => {
    localStorage.setItem('tlaic.app.themeMode', 'dark');
    window.dispatchEvent(
      new StorageEvent('storage', { key: 'tlaic.app.themeMode', newValue: 'dark' })
    );
  });
  await page.screenshot({ animations: 'disabled', path: join(evidence, 'dark.png') });
  // An explicit transport failure exercises recovery without inventing running work.
  await context.route('**/api/v1/running-agents**', (route) =>
    route.fulfill({
      status: 429,
      json: { error: { code: 'UNAVAILABLE', message: '隔离验收暂时不可用' } }
    })
  );
  await page.evaluate(() => window.dispatchEvent(new Event('keeco-session-metadata-changed')));
  await home.getByText('执行状态读取失败').waitFor({ timeout: 45000 });
  const trigger = home.getByRole('button', { name: '查看进度' });
  await trigger.click();
  const drawer = page.getByRole('dialog', { name: '处理记录' });
  await drawer.waitFor();
  await drawer.getByRole('button', { name: '重试' }).focus();
  await page.keyboard.press('Escape');
  await drawer.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.activeElement?.textContent?.includes('查看进度'));
  await context.unroute('**/api/v1/running-agents**');
  await home.getByRole('button', { name: '重试', exact: true }).click();
  await home.getByText('执行状态读取失败').waitFor({ state: 'hidden' });
  report.checks.push(
    'desktop and narrow layout; dark theme; real running endpoint error recovery; drawer Escape and focus restoration'
  );
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ animations: 'disabled', path: join(evidence, 'mobile-unchanged.png') });
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  console.error(report.error);
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  await page?.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  process.send?.({ root, report });
  host?.app.server.closeAllConnections();
  await host?.close();
}

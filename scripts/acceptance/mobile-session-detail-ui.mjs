// Presentation-only browser checks. All /api requests are intercepted; no business database is accessed.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright';
import { newEntityId } from '@keeco/ids';
const evidence = resolve('.local/mobile-session-detail-ui');
await mkdir(evidence, { recursive: true });
const account = newEntityId(),
  tenant = newEntityId(),
  project = newEntityId(),
  session = newEntityId();
const now = new Date().toISOString();
const projects = [
  {
    id: project,
    name: 'KeeCo',
    description: '',
    lifecycle: 'active',
    revision: 1,
    sessionCount: 1,
    updatedAt: now,
    createdAt: now
  },
  ...['产品设计', '每周阅读', '旅行计划'].map((name) => ({
    id: newEntityId(),
    name,
    description: '',
    lifecycle: 'active',
    revision: 1,
    sessionCount: 0,
    updatedAt: now,
    createdAt: now
  }))
];
const sessions = [
  {
    id: session,
    title: '简化日程并新增文本解析',
    revision: 1,
    controlRevision: 0,
    policyRevision: 1,
    stopEpoch: 0,
    mainRunId: null,
    createdAt: now,
    projectId: project,
    lifecycle: 'open',
    updatedAt: now
  }
];
const report = {
  presentationOnly: true,
  databaseAccess: false,
  checks: [],
  errors: [],
  unsupported: []
};
let timelinePage;
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true
  });
  await context.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (!path.startsWith('/api/')) return route.continue();
    let body;
    if (path === '/api/public/v1/auth-mode') body = { mode: 'managed' };
    else if (path.endsWith('/me'))
      body = {
        accountId: account,
        id: account,
        tenantId: tenant,
        displayName: 'Zhou Peng',
        email: '',
        roles: [],
        productSurface: 'application',
        unavailableFeatures: ['loginPresence']
      };
    else if (path === '/api/v1/projects')
      body = { available: true, localFoldersAvailable: false, projects };
    else if (path === `/api/v1/projects/${project}/sessions`) body = { sessions };
    else if (path === `/api/v1/projects/${project}`) body = { project: projects[0] };
    else if (path === '/api/v1/sessions') body = { sessions };
    else if (path === `/api/v1/sessions/${session}`)
      body = { session: sessions[0], role: 'owner', liveRun: null, inputs: [], eventHead: 0 };
    else if (path === `/api/v1/sessions/${session}/items`)
      body = timelinePage ??= {
        items: [
          {
            itemId: newEntityId(),
            sessionId: session,
            kind: 'user_message',
            parentItemId: null,
            revision: 1,
            throughCursor: '0',
            audience: 'members',
            payload: { text: '整理日程，并保留这次会话的记录。', inputSeq: 1 }
          },
          {
            itemId: newEntityId(),
            sessionId: session,
            kind: 'agent_message',
            parentItemId: null,
            revision: 1,
            throughCursor: '0',
            audience: 'members',
            payload: {
              text: '已整理日程，保留了原有会议记录。\n\n**当前尚未接通真实会议来源。** 授权成功后可继续同步。\n\n- 查看已有日程\n- 核对会议时间\n- 保留未完成事项\n\n长链接与代码会保留原文：https://example.com/meetings/calendar/synchronization/details?source=mobile-session-preview\n\n后续处理结果将继续显示在当前会话中。',
              answeringInputSeq: 1
            }
          }
        ],
        through: 0,
        hasMore: false,
        policyRevision: 1
      };
    else if (path === `/api/v1/sessions/${session}/events`)
      return route.fulfill({
        contentType: 'text/event-stream',
        body: ': presentation fixture\n\n'
      });
    else if (path === `/api/v1/sessions/${session}/creations`) body = { creations: [] };
    else if (path === `/api/v1/sessions/${session}/optimizations`) body = { optimizations: [] };
    else if (path === `/api/v1/sessions/${session}/members`) body = { members: [] };
    else if (path === '/api/v1/search/query')
      body = {
        items: [
          {
            ...sessions[0],
            kind: 'session',
            category: 'sessions',
            href: `/session/${session}`,
            excerpt: '',
            location: 'KeeCo',
            matchedField: 'title'
          }
        ],
        unavailable: [],
        hasMore: false
      };
    else if (path === '/api/v1/connections') body = { connections: [] };
    else {
      report.unsupported.push(path);
      return route.fulfill({ status: 503, json: { error: 'UI acceptance: service not supplied' } });
    }
    return route.fulfill({ json: body });
  });
  await context.addInitScript(
    ({ account, tenant, session }) =>
      localStorage.setItem(`keeco.session.pins.${tenant}:${account}`, JSON.stringify([session])),
    { account, tenant, session }
  );
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => report.errors.push(String(error)));
  page.on('console', (entry) => {
    if (entry.type() === 'error' && !entry.text().includes('Failed to load resource')) {
      (report.consoleErrors ??= []).push(entry.text());
    }
  });
  await page.goto(`http://127.0.0.1:5173/session/${session}`);
  await page.getByText('已整理日程，保留了原有会议记录。', { exact: false }).waitFor();
  const composer = page.locator('.sess-composer textarea').filter({ visible: true });
  const header = page.locator('.sess-header[data-mobile-detail]');
  await composer.fill('保留这段未发送的草稿');
  await composer.blur();
  for (const size of [
    { width: 390, height: 844 },
    { width: 320, height: 640 },
    { width: 844, height: 390 }
  ]) {
    await page.setViewportSize(size);
    await header.waitFor();
    const box = await composer.boundingBox();
    assert.ok(
      box && box.y >= 0 && box.y + box.height <= size.height,
      JSON.stringify({ size, box })
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false
    );
    assert.equal(await page.locator('.mobile-page-header').filter({ visible: true }).count(), 0);
    await page.screenshot({ path: join(evidence, `conversation-${size.width}.png`) });
    await page.getByRole('button', { name: '会话操作', exact: true }).click();
    const menu = page.locator('.sess-actions-menu-mobile').filter({ visible: true });
    await menu.waitFor();
    await page.waitForTimeout(300);
    const menuBox = await menu.boundingBox();
    assert.ok(
      menuBox &&
        menuBox.x >= 0 &&
        menuBox.x + menuBox.width <= size.width &&
        menuBox.y + menuBox.height <= size.height,
      JSON.stringify({ size, menuBox })
    );
    await page.screenshot({ path: join(evidence, `menu-${size.width}.png`) });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '打开工作区', exact: true }).click();
    await page.getByRole('region', { name: '标签页首页' }).waitFor();
    await page.getByRole('button', { name: '对话', exact: true }).click();
    assert.equal(await composer.inputValue(), '保留这段未发送的草稿');
    report.checks.push(
      `${size.width}px: one header, composer and menu inside viewport; workspace round trip keeps draft`
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '会话操作', exact: true }).click();
  await page.getByRole('menuitem', { name: '重命名会话', exact: true }).click();
  await page.getByRole('dialog').waitFor();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  assert.equal(await composer.inputValue(), '保留这段未发送的草稿');
  report.checks.push('existing rename dialog opens and cancelling retains draft');
  await page.getByRole('button', { name: '返回首页', exact: true }).click();
  await page.getByRole('heading', { name: 'KeeCo', exact: true }).waitFor();
  await page.getByRole('button', { name: '展开导航', exact: true }).click();
  await page.getByRole('link', { name: '设置', exact: true }).click();
  await page.getByText('主题模式', { exact: true }).waitFor();
  assert.equal(await page.locator('.mobile-page-header').filter({ visible: true }).count(), 1);
  await page.getByRole('button', { name: '暗色', exact: true }).click();
  await page.goto(`http://127.0.0.1:5173/session/${session}`);
  await header.waitFor();
  await composer.waitFor();
  await page.screenshot({ path: join(evidence, 'conversation-dark.png') });
  await page.getByRole('button', { name: '会话操作', exact: true }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(evidence, 'menu-dark.png') });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '会话操作', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: '浏览器交互', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  report.checks.push(
    'settings header restored after leaving session; dark theme and keyboard menu'
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: '打开浏览器交互', exact: true }).waitFor();
  assert.equal(await page.locator('.sess-header[data-mobile-detail]').count(), 0);
  await page.screenshot({ path: join(evidence, 'conversation-desktop.png') });
  report.checks.push('desktop toolbar retains its direct actions');
  assert.equal(report.errors.length, 0, report.errors.join('\n'));
  assert.equal(report.consoleErrors?.length ?? 0, 0, report.consoleErrors?.join('\n'));
  report.passed = true;
} catch (error) {
  const failedPage = browser.contexts()[0]?.pages()[0];
  if (failedPage) {
    await failedPage.screenshot({ path: join(evidence, 'failure.png') });
    report.visibleText = await failedPage.locator('body').innerText();
  }
  report.failure = String(error.stack ?? error);
  process.exitCode = 1;
} finally {
  await browser.close();
  report.cleaned = true;
  report.unsupported = [...new Set(report.unsupported)];
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

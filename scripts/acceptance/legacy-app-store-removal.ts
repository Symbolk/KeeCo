import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Page, type Browser } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/src/local-entry.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-store-removal-ui-'));
const evidence = resolve(
  process.argv[2] ?? 'docs/reviews/assets/2026-11-01-legacy-app-store-removal'
);
await mkdir(evidence, { recursive: true });
const socket = createServer();
await new Promise<void>((done) => socket.listen(0, '127.0.0.1', done));
const port = (socket.address() as { port: number }).port;
await new Promise<void>((done) => socket.close(() => done()));
const origin = `http://127.0.0.1:${port}`;
let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
let browser: Browser | undefined;
let inspectedPage: Page | undefined;
const report = {
  passed: false,
  cleaned: false,
  isolated: true,
  modelCalls: 0,
  checks: [] as string[],
  cleanupErrors: [] as string[],
  pageErrors: [] as string[],
  legacyRequests: [] as string[]
};
try {
  const key = randomBytes(32),
    cookieName = `isolated_store_${randomBytes(6).toString('hex')}`;
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      personal: {
        dataRoot: join(root, 'data'),
        externalAgents: {
          codex: null,
          claudeCode: null,
          opencode: null,
          zcode: null,
          workbuddy: null
        }
      },
      artifacts: { directory: join(root, 'attachments') },
      identity: { mode: 'local-default', localOrigin: origin, cookieName },
      dev: { ui: { upstream: process.env['KEECO_STORE_UI_UPSTREAM'] ?? 'http://127.0.0.1:5173' } },
      logging: { level: 'silent' }
    }),
    {
      admissionRuns: true,
      userTerminalHome: join(root, 'terminal'),
      hostKey: {
        id: 'isolated-store',
        state: async () => 'available' as const,
        current: async () => ({ keyId: 'isolated', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  const owner = await host.owners.bootstrap({
    ip: '127.0.0.1',
    userAgent: 'isolated-store-removal'
  });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addCookies([{ name: cookieName, value: owner.token, url: origin }]);
  const page = await context.newPage();
  inspectedPage = page;
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  page.on('request', (request) => {
    if (request.url().includes('/api/v1/plugin-market')) report.legacyRequests.push(request.url());
  });
  await page.goto(origin + '/market?manage=assets&tab=plugins&layout=all', {
    waitUntil: 'domcontentloaded'
  });
  const welcome = page.getByRole('button', { name: '先看看工作台', exact: true });
  if (await welcome.isVisible()) await welcome.click();
  await page.getByRole('tab', { name: '内置应用', exact: true }).waitFor();
  if (await welcome.isVisible()) await welcome.click();
  await page.getByText('成员与通讯录', { exact: true }).waitFor();
  report.checks.push('legacy_manage_query_uses_new_store');
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('.app-store-row-status')).every(
      (el) => !['读取安装状态', '读取应用状态'].includes(el.textContent ?? '')
    )
  );
  assert.equal(await page.locator('.app-store-row-status', { hasText: '已就绪' }).count(), 0);
  assert.equal(await page.locator('.app-store-row-copy > span', { hasText: /^KeeCo$/ }).count(), 0);
  assert.equal(await page.locator('.app-store-featured-card').count(), 2);
  assert.equal(await page.getByRole('button', { name: '全部内置应用', exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: '返回精选', exact: true }).count(), 0);
  assert.equal(await page.locator('a[data-store-item][href*="layout="]').count(), 0);
  report.checks.push('obsolete_directory_link_uses_grouped_catalog_without_directory_controls');
  assert.ok(await page.locator('.app-store-row-status', { hasText: '暂不可用' }).count());
  report.checks.push('catalog_omits_ready_and_publisher_summary_keeps_unavailable_and_covers');
  await page.screenshot({ path: join(evidence, 'store-desktop.png'), fullPage: true });
  await page.getByText('成员与通讯录', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(evidence, 'store-desktop-list.png'), fullPage: true });
  const agenda = page.getByRole('link', { name: /日程/ }).first();
  await agenda.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: '日程', exact: true }).waitFor();
  await page.getByRole('button', { name: '打开', exact: true }).waitFor();
  assert.equal(
    await page.getByRole('tab', { name: '功能介绍', exact: true }).getAttribute('aria-selected'),
    'true'
  );
  const intro = page.getByRole('region', { name: '功能介绍', exact: true });
  const features = page.getByRole('region', { name: '主要功能', exact: true });
  assert.ok((await intro.boundingBox())!.y < (await features.boundingBox())!.y);
  assert.equal(await page.getByRole('region', { name: '页面预览', exact: true }).count(), 0);
  assert.equal(await page.locator('.app-store-overview img').count(), 0);
  assert.ok((await intro.boundingBox())!.y < 1000);
  assert.equal(await page.getByText('支持平台', { exact: true }).count(), 0);
  await page.screenshot({ path: join(evidence, 'agenda-detail-desktop.png'), fullPage: true });
  await page.getByRole('tab', { name: '权限声明', exact: true }).click();
  await page.getByRole('combobox', { name: '读取日程的授权方式', exact: true }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: '搜索系统能力' }).count(), 0);
  assert.equal(await page.locator('.cap-catalog-toolbar').count(), 0);
  await page.screenshot({ path: join(evidence, 'agenda-permissions-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: join(evidence, 'agenda-permissions-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  report.checks.push('application_permissions_have_no_search_toolbar');
  await page.getByRole('tab', { name: '应用信息', exact: true }).click();
  await page.getByText('支持平台', { exact: true }).waitFor();
  assert.equal(await page.getByText('随 KeeCo 提供，无需安装。', { exact: true }).count(), 0);
  assert.ok(await page.getByRole('button', { name: '打开', exact: true }).isVisible());
  await page.getByRole('tab', { name: '功能介绍', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  assert.ok(await page.getByRole('button', { name: '打开', exact: true }).isVisible());
  await page.screenshot({ path: join(evidence, 'agenda-detail-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  report.checks.push(
    'detail_prioritizes_functionality_keeps_actions_and_moves_metadata_to_information'
  );
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await page.getByRole('heading', { name: '精选应用', exact: true }).waitFor();
  assert.ok(await agenda.evaluate((el) => el === document.activeElement));
  report.checks.push('keyboard_detail_return_preserves_discovery_and_focus');
  await page.getByRole('link', { name: /^文档/ }).click();
  await page.getByRole('heading', { name: '文档', exact: true }).waitFor();
  await page.getByRole('tab', { name: '应用信息', exact: true }).click();
  await page.getByText('支持平台', { exact: true }).waitFor();
  assert.equal(await page.getByText('随 KeeCo 提供，无需安装。', { exact: true }).count(), 0);
  await page.screenshot({
    path: join(evidence, 'documents-information-desktop.png'),
    fullPage: true
  });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({
    path: join(evidence, 'documents-information-mobile.png'),
    fullPage: true
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: '返回', exact: true }).click();
  report.checks.push('builtin_information_contains_metadata_without_installation_explanation');
  for (const category of [
    '系统应用',
    '外部应用',
    '智能体',
    '技能',
    '工作流',
    '模型',
    '插件',
    '内置应用'
  ]) {
    const tab = page.getByRole('tab', { name: category, exact: true });
    await tab.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      (label) =>
        Array.from(document.querySelectorAll('[role="tab"]')).some(
          (el) => el.textContent?.includes(label) && el.getAttribute('aria-selected') === 'true'
        ),
      category
    );
  }
  assert.equal(context.pages().length, 1);
  report.checks.push('eight_categories_keyboard_same_window');
  // The link and independent action control must share one row hover surface.
  for (const category of ['外部应用', '系统应用']) {
    await page.getByRole('tab', { name: category, exact: true }).click();
    const card = page.locator('.app-store-card').first();
    await card.waitFor();
    await page.getByRole('heading', { name: '应用商店', exact: true }).hover();
    const resting = await card.evaluate((el) => getComputedStyle(el).backgroundColor);
    const link = card.locator('a[data-store-item]');
    await link.hover();
    const hovered = await card.evaluate((el) => getComputedStyle(el).backgroundColor);
    assert.notEqual(hovered, resting);
    assert.equal(
      await link.evaluate((el) => getComputedStyle(el).backgroundColor),
      'rgba(0, 0, 0, 0)'
    );
    await card.locator('.app-store-install-actions').hover();
    assert.equal(await card.evaluate((el) => getComputedStyle(el).backgroundColor), hovered);
    await page.screenshot({
      path: join(
        evidence,
        category === '外部应用' ? 'external-app-hover-desktop.png' : 'os-app-hover-desktop.png'
      ),
      fullPage: true
    });
    await page.keyboard.press('Tab');
    await link.focus();
    assert.equal(await card.evaluate((el) => getComputedStyle(el).outlineStyle), 'solid');
  }
  report.checks.push('whole_card_hover_covers_content_and_actions_with_keyboard_focus');
  await page.getByRole('tab', { name: '系统应用', exact: true }).click();
  for (const name of ['相册', '通讯录', '日历', '短信']) {
    await page
      .locator('.app-store-row-copy strong')
      .filter({ hasText: new RegExp(`^${name}$`) })
      .waitFor();
  }
  assert.equal(await page.locator('a[data-store-item]').count(), 4);
  assert.equal(await page.locator('a[data-store-item] button').count(), 0);
  assert.equal(await page.getByRole('button', { name: '安装', exact: true }).count(), 4);
  await page.waitForFunction(() => document.querySelectorAll('.app-store-row-status').length === 0);
  const installationFilter = page.getByRole('combobox', { name: '安装状态', exact: true });
  await installationFilter.click();
  await page.getByTitle('已安装', { exact: true }).click();
  await page.getByText('没有匹配的应用', { exact: true }).waitFor();
  await installationFilter.click();
  await page.getByTitle('未安装', { exact: true }).click();
  await page.getByRole('link', { name: /短信/ }).waitFor();
  await installationFilter.press('Escape');
  await page.getByTitle('全部状态', { exact: true }).waitFor({ state: 'hidden' });
  assert.equal(await page.locator('a[data-store-item]').count(), 4);
  await page.screenshot({ path: join(evidence, 'os-apps-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: join(evidence, 'os-apps-mobile.png'), fullPage: true });
  await page.getByRole('link', { name: /短信/ }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: '短信', exact: true }).waitFor();
  await page.getByText('暂不支持安装', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: '打开', exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: '安装', exact: true }).isDisabled(), true);
  await page.screenshot({ path: join(evidence, 'os-sms-detail-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: join(evidence, 'os-sms-detail-desktop.png'), fullPage: true });
  report.checks.push('card_and_detail_share_install_action_without_nested_controls');
  await page.getByRole('button', { name: '返回', exact: true }).click();
  assert.equal(
    await page.getByRole('tab', { name: '系统应用', exact: true }).getAttribute('aria-selected'),
    'true'
  );
  assert.equal(new URL(page.url()).searchParams.get('status'), 'uninstalled');
  report.checks.push('installation_filter_distinguishes_receipts_and_survives_detail_return');
  await page.getByRole('combobox', { name: '安装状态', exact: true }).click();
  await page.getByTitle('全部状态', { exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  report.checks.push('four_real_os_descriptions_keep_platform_scopes_and_no_unprepared_actions');
  for (const [oldPath, newPath] of [
    ['/market/plugin?id=old', '/market/plugins'],
    ['/market/skill?id=old', '/market/skills'],
    ['/market/agents/detail?id=old', '/market/agents']
  ]) {
    await page.goto(origin + oldPath, { waitUntil: 'domcontentloaded' });
    await page.waitForURL(origin + newPath);
  }
  report.checks.push('old_detail_links_redirect_to_new_store');
  await page.goto(origin + '/market', { waitUntil: 'domcontentloaded' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('tab', { name: '内置应用', exact: true }).waitFor();
  await page.getByText('成员与通讯录', { exact: true }).waitFor();
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('.app-store-row-status')).every(
      (el) => el.textContent !== '读取安装状态'
    )
  );
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: join(evidence, 'store-mobile.png'), fullPage: true });
  await page.getByText('成员与通讯录', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(evidence, 'store-mobile-list.png'), fullPage: true });
  report.checks.push('390px_no_horizontal_page_overflow');
  assert.deepEqual(report.legacyRequests, []);
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  if (inspectedPage) {
    await inspectedPage.screenshot({ path: join(evidence, 'browser-failure.png'), fullPage: true });
    await writeFile(
      join(evidence, 'browser-failure.txt'),
      await inspectedPage.locator('body').innerText()
    );
  }
  throw error;
} finally {
  try {
    try {
      await browser?.close();
    } finally {
      await host?.close();
    }
  } catch (error) {
    report.passed = false;
    report.cleanupErrors.push(String(error));
  } finally {
    await rm(root, { recursive: true, force: true });
    report.cleaned = true;
    await writeFile(join(evidence, 'browser-report.json'), JSON.stringify(report, null, 2) + '\n');
  }
}
if (report.cleanupErrors.length) throw new Error(report.cleanupErrors.join('\n'));

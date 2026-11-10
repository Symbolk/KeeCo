// Real personal-local installation and connection persistence in disposable SQLite.
/* global document, innerWidth, getComputedStyle */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { createServer as createViteServer } from 'vite';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-skill-catalog-'));
const evidence = resolve('.local/skill-catalog');
const report = { passed: false, cleaned: false, isolated: true, checks: [], pageErrors: [] };
let host, browser, page, vite;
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
  const origin = `http://127.0.0.1:${port}`;
  const key = randomBytes(32),
    cookieName = `skill_catalog_${randomBytes(6).toString('hex')}`;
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
        id: 'isolated-skill-catalog',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated-skill-catalog', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  const login = await host.accounts.localDefault({
    ip: null,
    userAgent: 'isolated-skill-catalog'
  });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  context.setDefaultTimeout(15000);
  await context.addCookies([{ name: cookieName, value: login.login.token, url: origin }]);
  const api = async (path, data) => {
    const response =
      data === undefined
        ? await context.request.get(origin + path)
        : await context.request.post(origin + path, { headers: { origin }, data });
    assert.ok(response.ok(), `${path}: ${response.status()} ${await response.text()}`);
    return response.json();
  };
  const skills = (await api('/api/self/v1/skill')).data;
  assert.ok(skills.length > 0);
  const skill = skills.find(
    (item) => item.latestRevisionStatus === 'ready' && !item.latestRevisionRevoked
  );
  assert.ok(skill);
  report.skillName = skill.name;
  page = await context.newPage();
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.addLocatorHandler(
    page
      .getByRole('dialog')
      .filter({ has: page.getByRole('heading', { name: '连接模型', exact: true }) }),
    async (dialog) => {
      await dialog.locator('.ant-modal-close').click();
    }
  );
  await page.goto(origin + '/market/skills', { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: '浏览技能', exact: true }).waitFor();
  await page.getByRole('link', { name: `查看${skill.name}`, exact: true }).waitFor();
  assert.equal(
    await page
      .locator('.skills-hub-grid')
      .evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length),
    2
  );
  await page.getByRole('button', { name: '技能目录显示选项', exact: true }).click();
  await page.getByRole('menuitem', { name: '列表', exact: true }).click();
  await page.locator('.skills-hub-grid[data-layout="list"]').waitFor();
  assert.equal(
    await page
      .locator('.skills-hub-grid')
      .evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length),
    1
  );
  await page.getByRole('button', { name: '技能目录显示选项', exact: true }).click();
  await page.getByRole('menuitem', { name: '网格', exact: true }).click();
  await page.locator('.skills-hub-grid[data-layout="grid"]').waitFor();
  await page.getByRole('heading', { name: '技能', exact: true }).click();
  await page.getByRole('menu').waitFor({ state: 'hidden' });
  report.checks.push('grid_and_list_controls_change_actual_columns');
  await page.screenshot({ path: join(evidence, 'catalog-desktop.png') });
  await page.getByRole('button', { name: '导入开源技能', exact: true }).click();
  await page.getByRole('dialog').waitFor();
  await page.getByRole('dialog').locator('.ant-drawer-close').click();
  report.checks.push('direct_import_entry_opens_existing_drawer');
  const search = page.getByRole('searchbox', { name: '搜索技能', exact: true });
  await search.fill(skill.name);
  await page.getByRole('link', { name: `查看${skill.name}`, exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: skill.name, exact: true }).waitFor();
  await page.getByLabel('技能详情正文', { exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, 'detail-desktop.png') });
  await page.locator('.skill-file-disclosure > summary').focus();
  await page.keyboard.press('Enter');
  await page.getByRole('complementary', { name: '文件目录' }).waitFor();
  await page.getByRole('button', { name: '管理', exact: true }).click();
  await page.getByRole('button', { name: '编辑名称与描述', exact: true }).waitFor();
  assert.equal(await page.getByLabel('技能详情正文', { exact: true }).isVisible(), false);
  await page.getByRole('button', { name: '技能详情', exact: true }).click();
  await page.getByRole('complementary', { name: '文件目录' }).waitFor();
  await page.screenshot({ path: join(evidence, 'files-desktop.png') });
  await page.getByRole('button', { name: '返回目录', exact: true }).click();
  await search.waitFor();
  assert.equal(await search.inputValue(), skill.name);
  report.checks.push('keyboard_detail_files_management_and_filtered_return');
  await page.getByRole('tab', { name: '已安装', exact: true }).click();
  await page.getByRole('button', { name: '发现技能', exact: true }).click();
  await page.getByRole('tab', { name: '发现', exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('tab'), 'discover');
  report.checks.push('empty_installed_catalog_links_to_discovery');
  await page.getByRole('tab', { name: '浏览技能', exact: true }).click();
  assert.equal(await search.inputValue(), skill.name);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: join(evidence, `catalog-${width}.png`) });
    await page.getByRole('link', { name: `查看${skill.name}`, exact: true }).click();
    await page.getByRole('heading', { name: skill.name, exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    const management = page.getByRole('button', { name: '管理', exact: true });
    assert.ok(await management.evaluate((button) => button.scrollWidth <= button.clientWidth + 1));
    await page.screenshot({ path: join(evidence, `detail-${width}.png`) });
    await page.getByRole('button', { name: '返回目录', exact: true }).click();
  }
  report.checks.push('390_and_320px_catalog_detail_no_horizontal_overflow');
  let failRevision = true;
  await context.route('**/skill/revisions/detail*', async (route) => {
    if (failRevision)
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: { message: 'Isolated revision failure' } })
      });
    else await route.continue();
  });
  await page.goto(origin + '/market/skill?id=' + skill.id);
  await page.getByText('依赖服务暂不可用', { exact: true }).waitFor({ timeout: 60000 });
  assert.equal(await page.getByText('暂无说明', { exact: true }).count(), 0);
  failRevision = false;
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await page.getByText('依赖服务暂不可用', { exact: true }).waitFor({ state: 'hidden' });
  report.checks.push('revision_failure_is_not_empty_and_retry_recovers');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.waitForFunction(
    () => {
      const action = document.querySelector('.plugin-detail-actions button');
      return action && Number(getComputedStyle(action).color.match(/[\d.]+/g)?.[0]) > 150;
    },
    undefined,
    { timeout: 5000 }
  );
  await page.screenshot({ path: join(evidence, 'detail-dark.png'), animations: 'disabled' });
  report.checks.push('dark_theme_actions_and_document_readable');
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
  await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

/* global Event, URLSearchParams, document, innerWidth */
// Run only against ui-system-browser.mjs and community's temporary preview fixture.
import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
const fixture = JSON.parse(await readFile('.local/control-audit/browser-environment.json', 'utf8'));
assert.match(fixture.schema, /^ui_system_[a-f0-9]+$/);
assert.equal(new URL(fixture.admin).origin, 'http://127.0.0.1:4347');
const info = JSON.parse(await readFile(process.env.COMMUNITY_PREVIEW_INFO, 'utf8'));
assert.equal(info.password, 'Isolated-test-password-2026');
assert.equal(new URL(info.adminOrigin).hostname, '127.0.0.1');
assert.ok(!['5188', '8081'].includes(new URL(info.adminOrigin).port));
const evidence = resolve(
  process.env.ADMIN_EXPERIENCE_EVIDENCE || '.local/admin-experience-acceptance'
);
await mkdir(evidence, { recursive: true });
const report = {
  passed: false,
  checks: [],
  pageErrors: [],
  fixtures: { keecoSchema: fixture.schema, community: info.adminOrigin },
  cleanup: 'Fixture owners must be stopped after this runner.'
};
const browser = await chromium.launch({ headless: true });
let latest;
const track = (page) => {
  latest = page;
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => report.pageErrors.push(e.message));
};
const check = (name) => {
  report.checks.push(name);
  console.log('PASS:', name);
};
const screenshot = (page, name) =>
  page.screenshot({ path: resolve(evidence, name + '.png'), fullPage: true });
async function login(page, user) {
  await page.goto(info.adminOrigin + '/admin/login');
  await page.getByPlaceholder('请输入用户名或邮箱').fill(user);
  await page.getByPlaceholder('请输入密码').fill(info.password);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: /^登\s*录$/ }).click();
  await page.waitForURL('**/admin/publish/mine');
  await page.locator('input#name').waitFor();
}
try {
  const kc = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const kp = await kc.newPage();
  track(kp);
  await kp.goto(fixture.admin);
  await kp.waitForURL('**/tenant?tid=*');
  const tid = new URL(kp.url()).searchParams.get('tid');
  const base = new URL(fixture.admin).origin;
  const tagName = '审核回归' + Date.now();
  const tagUrl =
    `${base}/tenant/tags?` +
    new URLSearchParams({ tid, q: tagName, type: 'custom', status: 'disabled', pageSize: '20' });
  await kp.goto(tagUrl);
  assert.equal(await kp.getByPlaceholder('标签名称、徽标或描述').inputValue(), tagName);
  await kp.getByRole('button', { name: '新增标签', exact: true }).click();
  const dialog = kp.getByRole('dialog');
  const label = kp.getByRole('textbox', { name: '标签文本 · 标准字段', exact: true });
  await label.fill(tagName);
  await dialog.getByRole('switch').nth(1).click();
  const tagPattern = '**/api/v1/tags?*';
  await kp.route(tagPattern, (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { message: '隔离保存故障' } })
    })
  );
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await dialog.getByText('标签保存失败', { exact: true }).waitFor();
  assert.equal(await label.inputValue(), tagName);
  await dialog.locator('button.ant-btn-loading').waitFor({ state: 'hidden' });
  await kp.unroute(tagPattern);
  let writes = 0;
  await kp.route(tagPattern, async (route) => {
    writes++;
    await new Promise((r) => setTimeout(r, 250));
    await route.continue();
  });
  const [saved] = await Promise.all([
    kp.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/v1/tags' && r.request().method() === 'POST'
    ),
    dialog.getByRole('button', { name: '保存', exact: true }).click()
  ]);
  assert.equal(saved.status(), 201);
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(writes, 1);
  await kp.reload();
  await kp.getByText(tagName, { exact: true }).waitFor();
  assert.equal(await kp.getByPlaceholder('标签名称、徽标或描述').inputValue(), tagName);
  assert.equal(new URL(kp.url()).searchParams.get('status'), 'disabled');
  await screenshot(kp, 'keeco-tags');
  check('KeeCo 标签：失败保留输入、就地报错、真实保存、刷新恢复筛选和记录');
  await kp.goto(
    `${base}/tenant/models?` +
      new URLSearchParams({
        tid,
        q: 'GPT',
        status: 'disabled',
        modelSource: 'open',
        pageSize: '20'
      })
  );
  await kp.locator('input[value="GPT"]').waitFor();
  await kp.reload();
  await kp.locator('input[value="GPT"]').waitFor();
  assert.equal(new URL(kp.url()).searchParams.get('modelSource'), 'open');
  await kp.getByRole('button', { name: '重置', exact: true }).click();
  await kp.waitForURL(
    (u) =>
      !u.searchParams.has('modelSource') &&
      !u.searchParams.has('status') &&
      !u.searchParams.has('q')
  );
  assert.equal(new URL(kp.url()).searchParams.get('tid'), tid);
  assert.equal(new URL(kp.url()).searchParams.get('pageSize'), '20');
  check('KeeCo 模型：刷新恢复查询，重置清除筛选并保留管理范围和每页条数');
  await kp.goto(`${base}/tenant/plugins?` + new URLSearchParams({ tid }));
  await kp.getByRole('tab', { name: '已安装', exact: true }).click();
  await kp.reload();
  await kp.getByRole('tab', { name: '已安装', exact: true, selected: true }).waitFor();
  assert.equal(new URL(kp.url()).searchParams.get('tid'), tid);
  check('KeeCo 插件：刷新保留页签与管理范围');
  await kp.setViewportSize({ width: 390, height: 844 });
  await kp.goto(tagUrl);
  await kp.getByText(tagName, { exact: true }).waitFor();
  assert.ok(await kp.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await kp.getByPlaceholder('标签名称、徽标或描述').focus();
  await kp.keyboard.press('Tab');
  assert.ok(await kp.evaluate(() => document.activeElement !== document.body));
  await screenshot(kp, 'keeco-tags-mobile');
  check('KeeCo 标签：390px 页面和键盘焦点');
  const pc = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const p = await pc.newPage();
  track(p);
  await login(p, info.owner);
  await p.locator('#name').fill('发布平台');
  await p.getByRole('button', { name: /查\s*询/ }).click();
  await p.getByRole('link', { name: '发布平台能力', exact: true }).click();
  const detailURL = p.url();
  await p.getByRole('link', { name: '返回我的内容' }).click();
  assert.equal(await p.locator('#name').inputValue(), '发布平台');
  await p.reload();
  assert.equal(await p.locator('#name').inputValue(), '发布平台');
  await p.getByRole('link', { name: '发布平台能力', exact: true }).click();
  const version = '9.9.' + Date.now();
  await p.locator('#release-version').fill(version);
  await p.locator('#release-changelog').fill('隔离验收版本');
  await p.getByRole('link', { name: '返回我的内容' }).click();
  await p.getByRole('link', { name: '发布平台能力', exact: true }).click();
  assert.equal(await p.locator('#release-version').inputValue(), version);
  await p.reload();
  assert.equal(await p.locator('#release-version').inputValue(), version);
  const versionPattern = '**/api/capabilities/versions?*';
  await p.route(versionPattern, (r) =>
    r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"隔离发布故障"}' })
  );
  await p.getByRole('button', { name: '发布版本', exact: true }).click();
  await p.getByText('隔离发布故障', { exact: true }).waitFor();
  assert.equal(await p.locator('#release-version').inputValue(), version);
  await p.locator('button.ant-btn-loading').waitFor({ state: 'hidden' });
  await p.unroute(versionPattern);
  let posts = 0;
  await p.route(versionPattern, async (r) => {
    posts++;
    await new Promise((done) => setTimeout(done, 250));
    await r.continue();
  });
  const posted = p.waitForResponse(
    (r) => r.url().includes('/capabilities/versions?') && r.request().method() === 'POST'
  );
  await p.locator('form').evaluate((f) => {
    for (let n = 0; n < 2; n++)
      f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  assert.equal((await posted).status(), 201);
  await p.getByText(version, { exact: true }).waitFor();
  assert.equal(posts, 1);
  assert.equal(await p.locator('#release-version').inputValue(), '');
  await p.reload();
  await p.getByText(version, { exact: true }).waitFor();
  check('community：列表返回与刷新、版本草稿恢复、失败重试、防重复提交、真实保存与成功清空');
  await screenshot(p, 'community-version');
  await p.goto(info.adminOrigin + '/admin/publish/capability');
  await p.locator('#capability-name').fill('隔离输入保护');
  await p.getByRole('link', { name: '我的内容', exact: true }).first().click();
  await p.getByRole('dialog').waitFor();
  await p.getByRole('button', { name: '继续编辑', exact: true }).click();
  assert.equal(await p.locator('#capability-name').inputValue(), '隔离输入保护');
  await p.getByRole('link', { name: '我的内容', exact: true }).first().click();
  await p.getByRole('button', { name: '放弃修改并离开', exact: true }).click();
  await p.goto(info.adminOrigin + '/admin/publish/skill');
  await p.locator('form').waitFor();
  const area = p.getByRole('region', { name: '页面内容', exact: true });
  await area.evaluate((el) => {
    el.scrollTop = 500;
    el.dispatchEvent(new Event('scroll'));
  });
  const scroll = await area.evaluate((el) => el.scrollTop);
  assert.ok(scroll > 100);
  await p.getByRole('tab', { name: '我的内容', exact: true }).click();
  await p.getByRole('tab', { name: '发布 Skill', exact: true }).click();
  await p.waitForFunction(
    (target) => Math.abs(document.querySelector('.admin-workspace').scrollTop - target) < 2,
    scroll
  );
  check('community：未保存离开确认、取消保留输入、工作页返回恢复滚动');
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(detailURL);
  await p.locator('#release-version').waitFor();
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await p.locator('#release-version').focus();
  await p.keyboard.press('Tab');
  assert.ok(await p.evaluate(() => document.activeElement !== document.body));
  await screenshot(p, 'community-version-mobile');
  check('community：390px 发布表单和键盘操作');
  const ac = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const a = await ac.newPage();
  track(a);
  await login(a, 'admin');
  for (const path of [
    '/admin/home',
    '/admin/workbench',
    '/admin/content/articles',
    '/admin/briefings',
    '/admin/governance/teams',
    '/admin/system/access-requests',
    '/admin/publish/profile',
    '/admin/publish/team'
  ]) {
    await a.goto(info.adminOrigin + path);
    await a.locator('#admin-main').waitFor();
    await a.waitForFunction(
      () => (document.querySelector('#admin-main')?.textContent?.trim().length ?? 0) > 5
    );
    assert.ok(
      !/页面不存在|Application error/.test(await a.locator('#admin-main').innerText()),
      path
    );
    check('community 管理页面读取：' + path);
  }
  await a.goto(info.adminOrigin + '/admin/home');
  await a.getByText('运营资产', { exact: true }).waitFor();
  assert.ok(!(await a.locator('body').innerText()).includes('先处理需要决策的事项'));
  await screenshot(a, 'community-home');
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = String(error.stack || error);
  if (latest) {
    await screenshot(latest, 'failure').catch(() => {});
    report.lastPage = await latest
      .locator('body')
      .innerText()
      .catch(() => '');
  }
  throw error;
} finally {
  await browser.close();
  report.browserClosed = true;
  await writeFile(resolve(evidence, 'report.json'), JSON.stringify(report, null, 2));
}

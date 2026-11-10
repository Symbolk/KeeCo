import assert from 'node:assert/strict';
import { chromium } from 'playwright';

// Called only by the dedicated TEST fixture after its HTTP server is listening.
export async function verifyCapabilityAuthorizationUI(baseUrl) {
  const browser = await chromium.launch({ headless: true });
  const errors = [];
  const failures = [];
  const unavailable = [];
  const responseChecks = [];
  const authResponses = [];
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (response.status() === 401)
      responseChecks.push(
        (async () => {
          const body = await response.json().catch(() => null);
          const headers = await response.request().allHeaders();
          authResponses.push({
            path: new URL(response.url()).pathname,
            code: body?.error?.code,
            start: response.request().timing().startTime,
            cookieNames: (headers.cookie ?? '')
              .split(';')
              .map((part) => part.trim().split('=')[0])
              .filter(Boolean)
          });
        })()
      );
    if (response.status() >= 500)
      responseChecks.push(
        (async () => {
          const body = await response.json().catch(() => null);
          // This fixture intentionally has no external community model directory.
          // Keep its explicit unavailable state in the report; other 5xx are failures.
          if (
            response.status() === 503 &&
            response.url() === `${baseUrl}/api/v1/model-hub` &&
            (body === null || body?.error?.code === 'community_model_hub_unavailable')
          )
            unavailable.push('community_model_hub_unavailable');
          else failures.push({ status: response.status(), url: response.url(), body });
        })()
      );
  });
  const url = `${baseUrl}/authorizations`;
  const catalog = async () => {
    const response = await page.request.get(`${baseUrl}/api/v1/account/capability-authorizations`);
    assert.equal(response.status(), 200);
    return (await response.json()).capabilities;
  };
  const control = (name) => page.getByRole('combobox', { name: `${name}的授权方式`, exact: true });
  const selectOption = async (combobox, label) => {
    await combobox.click();
    await page
      .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
      .getByText(label, { exact: true })
      .click();
  };
  const selectMode = (name, label) => selectOption(control(name), label);
  const recordScope = page.getByRole('combobox', { name: '授权记录范围', exact: true });
  const saved = async (action, path = '/capability-settings/mode') => {
    const response = page.waitForResponse(
      (r) => r.url().endsWith(path) && r.request().method() === 'POST'
    );
    await action();
    assert.equal((await response).status(), 200);
  };
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.getByLabel('邮箱或用户名').fill('capability-ui@example.test');
    await page.getByLabel('密码', { exact: true }).fill('Capability-ui-isolated-123');
    const loginResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/v1/auth/login') && response.request().method() === 'POST'
    );
    await page.getByRole('button', { name: '登录', exact: true }).click();
    const loggedIn = await loginResponse;
    assert.equal(loggedIn.status(), 200);
    console.log(JSON.stringify({ loginRequestStart: loggedIn.request().timing().startTime }));
    // Authentication must restore the originally requested authorization page.
    await page.waitForURL(url);
    await control('查找知识库').waitFor();
    const initial = await catalog();
    assert.ok(initial.length >= 146);
    assert.equal(await page.locator('.cap-row').count(), initial.length);

    // Both panes scroll independently; scrolling the navigation must not move the list.
    await page.setViewportSize({ width: 1600, height: 600 });
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve))
        )
    );
    const scroll = await page.evaluate(() => {
      const nav = globalThis.document.querySelector('.cap-directory-nav nav');
      const list = globalThis.document.querySelector('.cap-directory-list');
      const before = list.scrollTop;
      nav.scrollTop = 200;
      return { nav: nav.scrollTop, list: list.scrollTop, before };
    });
    assert.ok(scroll.nav > 0, 'Category navigation must scroll independently');
    assert.equal(scroll.list, scroll.before);
    await page.setViewportSize({ width: 1600, height: 900 });

    await saved(() => selectMode('查找知识库', '持续允许'));
    assert.equal((await catalog()).find((c) => c.id === 'knowledge.bases.search').enabled, true);
    await page.reload();
    await control('查找知识库').waitFor();
    assert.ok(
      await control('查找知识库').evaluate((el) =>
        el.closest('.ant-select').textContent.includes('持续允许')
      )
    );
    await selectOption(recordScope, '我的授权');
    await page.getByRole('button', { name: '查看查找知识库详情', exact: true }).click();
    const detail = page.getByRole('dialog');
    await detail.waitFor();
    assert.ok((await detail.innerText()).includes('knowledge.bases.search'));
    await detail.getByRole('heading', { name: '权限范围', exact: true }).waitFor();
    await detail.getByRole('heading', { name: '操作影响', exact: true }).waitFor();
    assert.equal(await detail.getByRole('switch').count(), 0);
    await page.keyboard.press('Escape');
    await detail.waitFor({ state: 'hidden' });
    await selectOption(recordScope, '全部能力');
    await page
      .getByRole('navigation', { name: '能力分类' })
      .getByRole('button', { name: /^知识/ })
      .click();
    const group = page.getByRole('switch', { name: '允许知识分组全部操作', exact: true });
    await group.click();
    await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
    assert.equal((await catalog()).filter((c) => c.domain === '知识' && c.enabled).length, 1);
    await group.click();
    await saved(
      () =>
        page
          .getByRole('dialog')
          .getByRole('button', { name: '允许这 2 项操作', exact: true })
          .click(),
      '/capability-settings/batch'
    );
    assert.equal((await catalog()).filter((c) => c.domain === '知识' && c.enabled).length, 3);
    await page
      .getByRole('navigation', { name: '能力分类' })
      .getByRole('button', { name: /^全部能力/ })
      .click();
    await page.getByRole('textbox', { name: '搜索系统能力' }).fill('session.create');
    await page.getByRole('button', { name: '查看创建会话详情', exact: true }).waitFor();
    assert.equal(await page.locator('.cap-row').count(), 1);
    await page.getByRole('button', { name: '查看创建会话详情', exact: true }).click();
    await detail.waitFor();
    assert.ok((await detail.innerText()).includes('session.create'));
    await detail.evaluate(async (element) => {
      await new Promise((done) =>
        globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(done))
      );
      await Promise.all(
        element.ownerDocument
          .getAnimations()
          .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
          .map((animation) => animation.finished.catch(() => {}))
      );
    });
    await page.screenshot({ path: '.local/plugins-app-detail.png', animations: 'disabled' });
    await page.keyboard.press('Escape');
    await page.getByRole('textbox', { name: '搜索系统能力' }).fill('');
    await saved(() => selectMode('查找知识库', '停用'));
    assert.equal((await catalog()).find((c) => c.id === 'knowledge.bases.search').enabled, false);
    assert.ok(
      await control('查找知识库').evaluate((el) =>
        el.closest('.ant-select').textContent.includes('停用')
      )
    );
    await page.screenshot({ path: '.local/plugins-app-authorization.png', animations: 'disabled' });
    await page.setViewportSize({ width: 390, height: 844 });
    await control('查找知识库').scrollIntoViewIfNeeded();
    await control('查找知识库').focus();
    assert.equal(
      await control('查找知识库').evaluate(
        (element) => element === globalThis.document.activeElement
      ),
      true
    );
    assert.ok(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth
      )
    );
    await page.screenshot({
      path: '.local/plugins-app-authorization-narrow.png',
      animations: 'disabled'
    });
    await Promise.all(responseChecks);
    assert.deepEqual(errors, []);
    assert.deepEqual(failures, []);
    const result = {
      ui: 'passed',
      capabilities: initial.length,
      independentScroll: true,
      narrowKeyboard: true,
      persistedToggle: true,
      grantDetails: true,
      batchCancelAndSave: true,
      search: true,
      revoke: true,
      pageErrors: errors,
      unavailableExternalServices: [...new Set(unavailable)],
      serverErrors: failures
    };
    console.log(JSON.stringify(result));
    return result;
  } catch (error) {
    await Promise.all(responseChecks);
    console.error(
      JSON.stringify({
        uiFailure: String(error),
        path: new URL(page.url()).pathname,
        visibleText: (await page.locator('body').innerText()).slice(0, 5000),
        errors,
        failures,
        authResponses
      })
    );
    await page.screenshot({ path: '.local/capability-authorization-failure.png' }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
}

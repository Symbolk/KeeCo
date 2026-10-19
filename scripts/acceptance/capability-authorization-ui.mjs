import assert from 'node:assert/strict';
import { chromium } from 'playwright';

// Called only by the dedicated TEST fixture after its HTTP server is listening.
export async function verifyCapabilityAuthorizationUI(baseUrl) {
  const browser = await chromium.launch({ headless: true });
  const errors = [];
  const failures = [];
  const unavailable = [];
  const responseChecks = [];
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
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
  const url = `${baseUrl}/settings?section=authorizations`;
  const catalog = async () => {
    const response = await page.request.get(`${baseUrl}/api/v1/account/capability-authorizations`);
    assert.equal(response.status(), 200);
    return (await response.json()).capabilities;
  };
  const toggle = (name) => page.getByRole('switch', { name: `允许使用${name}`, exact: true });
  const saved = async (action, path = '/capability-settings') => {
    const response = page.waitForResponse(
      (r) => r.url().endsWith(path) && r.request().method() === 'POST'
    );
    await action();
    assert.equal((await response).status(), 200);
  };
  try {
    await page.goto(url);
    await page.getByLabel('邮箱或用户名').fill('capability-ui@example.test');
    await page.getByLabel('密码', { exact: true }).fill('Capability-ui-isolated-123');
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await page.waitForURL(`${baseUrl}/`);
    const later = page.getByRole('button', { name: '先看看工作台' });
    if (
      await later.waitFor({ timeout: 2000 }).then(
        () => true,
        () => false
      )
    )
      await later.click();
    await page.goto(url);
    await toggle('查找知识库').waitFor();
    // Browser fetch may cancel a failed response body. Check the exact outage
    // via authenticated HTTP before accepting that one endpoint's 503 below.
    const hub = await page.request.get(`${baseUrl}/api/v1/model-hub`);
    assert.equal(hub.status(), 503);
    assert.equal((await hub.json()).error.code, 'community_model_hub_unavailable');
    const initial = await catalog();
    assert.ok(initial.length >= 146);
    assert.equal(await page.locator('.cap-row').count(), initial.length);

    // Both panes scroll independently; scrolling the navigation must not move the list.
    await page.setViewportSize({ width: 1600, height: 600 });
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

    await saved(() => toggle('查找知识库').click());
    assert.equal((await catalog()).find((c) => c.id === 'knowledge.bases.search').enabled, true);
    await page.reload();
    await page.waitForSelector('[aria-label="允许使用查找知识库"][aria-checked="true"]');
    await page.getByRole('tab', { name: /我的授权/ }).click();
    await page.getByRole('button', { name: '查看查找知识库详情', exact: true }).click();
    const detail = page.getByRole('dialog');
    await detail.waitFor();
    assert.ok((await detail.innerText()).includes('knowledge.bases.search'));
    assert.ok((await detail.innerText()).includes('KeeCo 能力说明'));
    assert.ok((await detail.innerText()).includes('可能产生的影响'));
    assert.equal(await detail.getByRole('switch').count(), 0);
    await page.keyboard.press('Escape');
    await detail.waitFor({ state: 'hidden' });
    await page.getByRole('tab', { name: /系统能力/ }).click();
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
          .getByRole('button', { name: /我已了解/ })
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
    await saved(() => toggle('查找知识库').click());
    assert.equal((await catalog()).find((c) => c.id === 'knowledge.bases.search').enabled, false);
    await page.waitForSelector('[aria-label="允许使用查找知识库"][aria-checked="false"]');
    await page.screenshot({ path: '.local/plugins-app-authorization.png', animations: 'disabled' });
    await Promise.all(responseChecks);
    assert.deepEqual(errors, []);
    assert.deepEqual(failures, []);
    console.log(
      JSON.stringify({
        ui: 'passed',
        capabilities: initial.length,
        independentScroll: true,
        persistedToggle: true,
        grantDetails: true,
        batchCancelAndSave: true,
        search: true,
        revoke: true,
        pageErrors: errors,
        unavailableExternalServices: [...new Set(unavailable)],
        serverErrors: failures
      })
    );
  } finally {
    await browser.close();
  }
}

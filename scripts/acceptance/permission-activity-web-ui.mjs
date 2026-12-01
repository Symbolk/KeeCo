import assert from 'node:assert/strict';
import { chromium } from 'playwright';

// Called only by the dedicated TEST fixture after its HTTP server is listening.
export async function verifyPermissionActivityUI(baseUrl) {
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
  const url = `${baseUrl}/permission-control`;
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
    await page.waitForURL(url);
    const grants = page.getByRole('tabpanel', { name: '生效中的授权' });
    await grants.getByText('当前没有生效中的授权', { exact: true }).waitFor();
    await page.screenshot({
      path: '.local/permission-activity-desktop.png',
      animations: 'disabled'
    });
    await grants.getByRole('button', { name: '查看记录', exact: true }).click();
    const records = page.getByRole('tabpanel', { name: '记录', exact: true });
    await records.getByText('暂无记录', { exact: true }).waitFor();
    await page.screenshot({
      path: '.local/permission-records-desktop.png',
      animations: 'disabled'
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('tab', { name: '记录', exact: true }).focus();
    assert.ok(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth
      )
    );
    await page.screenshot({ path: '.local/permission-records-narrow.png', animations: 'disabled' });
    await Promise.all(responseChecks);
    assert.deepEqual(errors, []);
    assert.deepEqual(failures, []);
    const result = {
      ui: 'passed',
      activityAfterLogin: true,
      recordsVisible: true,
      narrowLayout: true,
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
    await page.screenshot({ path: '.local/permission-activity-web-failure.png' }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
}

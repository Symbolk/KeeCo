/* global document, innerWidth, getComputedStyle */
// Real isolated settings/memory writes. No model calls or daily-data mutations.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium, webkit } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-mobile-feedback-'));
const evidence = resolve(process.env.MOBILE_FEEDBACK_EVIDENCE ?? '.local/mobile-feedback-browser');
await mkdir(evidence, { recursive: true });
const report = {
  isolated: true,
  modelCalls: 0,
  checks: [],
  spacing: [],
  pageErrors: [],
  passed: false,
  cleaned: false
};
let host, browser;
try {
  for (const [name, engine] of [
    ['chromium', chromium],
    ['webkit', webkit]
  ]) {
    const socket = createServer();
    await new Promise((done) => socket.listen(0, '127.0.0.1', done));
    const port = socket.address().port;
    await new Promise((done) => socket.close(done));
    const origin = `http://127.0.0.1:${port}`;
    const key = randomBytes(32);
    host = await startPersonalLocal(
      configSchema.parse({
        server: { host: '127.0.0.1', port },
        identity: { mode: 'local-default', localOrigin: origin, cookieName: `feedback_${name}` },
        personal: { dataRoot: join(root, name, 'data') },
        artifacts: { directory: join(root, name, 'attachments') },
        dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
        logging: { level: 'silent' }
      }),
      {
        admissionRuns: true,
        hostKey: {
          id: 'feedback',
          state: async () => 'available',
          current: async () => ({ keyId: 'feedback', key }),
          historical: async () => null,
          close: async () => {}
        }
      }
    );
    browser = await engine.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => report.pageErrors.push(String(error)));
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      return url.origin === origin ||
        url.hostname === '127.0.0.1' ||
        ['blob:', 'data:'].includes(url.protocol)
        ? route.continue()
        : route.abort();
    });
    const boot = await page.request.post(origin + '/api/v1/auth/local-default', {
      headers: {
        origin,
        'x-keeco-local-bootstrap': '1',
        'x-keeco-local-proof': host.issueLocalBootstrapProof()
      },
      data: {}
    });
    assert.equal(boot.status(), 200);
    await page.goto(origin + '/memory/personal');
    await page.getByRole('button', { name: '添加记忆', exact: true }).waitFor();
    assert.deepEqual(await page.locator('h1:visible').allTextContents(), ['记忆']);
    assert.equal(await page.getByRole('tab', { name: '团队记忆' }).count(), 0);
    await page.screenshot({ path: join(evidence, `${name}-memory-empty.png`) });
    await page.getByRole('button', { name: '添加记忆', exact: true }).click();
    const editor = page.getByRole('dialog', { name: '编辑个人记忆' });
    const text = '回答先写结论。\n\n涉及权限变化时先说明影响。';
    await editor.getByRole('textbox', { name: '记忆正文' }).fill(text);
    await editor.getByRole('button', { name: '保存', exact: true }).click();
    await editor.waitFor({ state: 'hidden' });
    await page.getByText('回答先写结论。', { exact: true }).waitFor();
    await page.reload();
    await page.getByText('涉及权限变化时先说明影响。', { exact: true }).waitFor();
    await page.getByText('更多操作', { exact: true }).click();
    await page.getByRole('button', { name: '版本历史', exact: true }).click();
    await page.getByRole('dialog', { name: '版本历史' }).waitFor();
    await page.getByRole('dialog', { name: '版本历史' }).getByText(text, { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog', { name: '版本历史' }).waitFor({ state: 'hidden' });
    await page.getByText('更多操作', { exact: true }).click();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      report.spacing.push(
        await page.evaluate(
          ({ name, width }) => {
            const selectors = [
              '.mobile-page-header',
              '.settings-layout-panel-inner',
              '.settings-layout-heading',
              '.resource-explorer',
              '.resource-main',
              '.resource-content',
              '.scoped-memory-heading',
              '.memory-heading',
              '.memory-document-body'
            ];
            return {
              browser: name,
              width,
              elements: selectors.map((selector) => {
                const el = document.querySelector(selector);
                if (!el) return { selector, absent: true };
                const rect = el.getBoundingClientRect();
                const style = getComputedStyle(el);
                return {
                  selector,
                  top: rect.top,
                  bottom: rect.bottom,
                  height: rect.height,
                  padding: style.padding,
                  margin: style.margin,
                  display: style.display
                };
              })
            };
          },
          { name, width }
        )
      );
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.screenshot({ path: join(evidence, `${name}-memory-${width}.png`) });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + '/settings?section=preferences');
    await page.getByRole('heading', { name: '会话偏好', level: 1 }).waitFor();
    assert.deepEqual(await page.locator('h1:visible').allTextContents(), ['会话偏好']);
    await page.screenshot({ path: join(evidence, `${name}-preferences.png`) });
    report.checks.push(
      `${name}: empty-add-save-reload-history-and-320/390/1280-layout; single-settings-title`
    );
    await browser.close();
    browser = undefined;
    await host.close();
    host = undefined;
  }
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

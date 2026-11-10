// Shared UI and real attachment persistence in a disposable host; no model calls.
/* global document, window, localStorage, StorageEvent, innerWidth, getComputedStyle */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-composer-menu-'));
const evidence = resolve(process.argv[2] ?? '.local/mobile-composer-menu');
const uiOnly = process.argv.includes('--ui-only');
await mkdir(evidence, { recursive: true });
const report = {
  passed: false,
  cleaned: false,
  isolated: true,
  modelCalls: 0,
  nativePickersVerified: false,
  attachmentPersistenceVerified: false,
  uiOnly,
  checks: [],
  pageErrors: []
};
let host, browser;
try {
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`;
  const key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `composer_menu_${process.pid}`
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'error' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'composer-menu',
        state: async () => 'available',
        current: async () => ({ keyId: 'composer-menu', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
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
  assert.equal(boot.status(), 200, await boot.text());
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.goto(origin + '/session');
  const input = page.getByRole('textbox', { name: '消息输入' });
  const trigger = page.getByRole('button', { name: '打开扩展菜单' });
  const menu = page.getByRole('listbox', { name: '添加内容' });
  await input.fill('保留这份草稿');
  for (const mode of ['light', 'dark']) {
    await page.evaluate((value) => {
      localStorage.setItem('tlaic.app.themeMode', value);
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'tlaic.app.themeMode', newValue: value })
      );
    }, mode);
    for (const [width, height] of [
      [390, 844],
      [320, 740],
      [390, 500],
      [320, 360]
    ]) {
      await page.setViewportSize({ width, height });
      await input.focus();
      await trigger.click();
      await menu.waitFor();
      assert.deepEqual(await menu.getByRole('option').allTextContents(), [
        '相机',
        '照片',
        '文件',
        '插件',
        '方案模式',
        '追求目标'
      ]);
      assert.equal(await input.evaluate((el) => document.activeElement === el), true);
      const geometry = await menu.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const viewport = window.visualViewport;
        const trigger = [...document.querySelectorAll('.agent-home-extension-trigger')]
          .find((button) => button.getBoundingClientRect().width > 0)
          .getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          x: r.x,
          y: r.y,
          width: r.width,
          height: r.height,
          bottom: r.bottom,
          triggerBottom: trigger.bottom,
          viewportBottom: (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight),
          rowHeights: [...el.querySelectorAll('[role="option"]')].map(
            (row) => row.getBoundingClientRect().height
          ),
          radius: style.borderRadius,
          shadow: style.boxShadow,
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight
        };
      });
      await page.screenshot({ path: join(evidence, `${mode}-${width}-${height}.png`) });
      report.checks.push({ mode, width, height, geometry });
      assert(
        geometry.x >= 0 && geometry.y >= 0 && geometry.bottom <= geometry.triggerBottom,
        JSON.stringify(geometry)
      );
      assert(geometry.bottom <= geometry.viewportBottom);
      assert(geometry.rowHeights.every((value) => value >= 56));
      assert(
        await page.locator('.agent-home-send:visible').evaluate((button) => {
          const rect = button.getBoundingClientRect();
          return button.contains(
            document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
          );
        }),
        'send control remains exposed'
      );
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true
      );
      await page.screenshot({ path: join(evidence, `${mode}-${width}-${height}.png`) });
      await menu.screenshot({ path: join(evidence, `${mode}-${width}-${height}-menu.png`) });
      await page.keyboard.press('ArrowDown');
      assert.equal(
        await menu
          .getByRole('option', { name: '相机', exact: true })
          .evaluate((el) => document.activeElement === el),
        true
      );
      await page.keyboard.press('End');
      assert.equal(
        await menu
          .getByRole('option', { name: '追求目标' })
          .evaluate((el) => document.activeElement === el),
        true
      );
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'hidden' });
      assert.equal(await input.inputValue(), '保留这份草稿');
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await trigger.click();
  await menu.getByRole('option', { name: '方案模式' }).click();
  await trigger.click();
  assert.equal(
    await menu.getByRole('option', { name: '方案模式' }).getAttribute('aria-selected'),
    'true'
  );
  await page.keyboard.press('Escape');
  await page.reload();
  await trigger.click();
  assert.equal(
    await menu.getByRole('option', { name: '方案模式' }).getAttribute('aria-selected'),
    'true'
  );
  await menu.getByRole('option', { name: '方案模式' }).click();
  await trigger.click();
  await menu.getByRole('option', { name: '追求目标' }).click();
  const goal = page.getByRole('dialog', { name: '目标预算' });
  await goal.getByRole('button', { name: '取消' }).click();
  assert.equal(await input.inputValue(), '保留这份草稿');
  await trigger.click();
  await menu.getByRole('option', { name: '插件', exact: true }).click();
  const plugins = page.getByRole('dialog', { name: '会话插件组合' });
  await plugins.waitFor();
  await page.keyboard.press('Escape');
  await plugins.waitFor({ state: 'hidden' });
  report.checks.push('plan toggle and reload; goal and plugin dialogs retain draft');
  if (!uiOnly)
    for (const label of ['相机', '照片', '文件']) {
      await trigger.click();
      const chooser = page.waitForEvent('filechooser');
      await menu.getByRole('option', { name: label, exact: true }).click();
      const picker = await chooser;
      if (label === '相机')
        assert.equal(await picker.element().getAttribute('capture'), 'environment');
      const result = page.waitForResponse(
        (response) =>
          response.url().endsWith('/api/self/v1/agent-attachments') &&
          response.request().method() === 'POST'
      );
      await picker.setFiles({
        name: label === '文件' ? 'menu.txt' : `${label}.png`,
        mimeType: label === '文件' ? 'text/plain' : 'image/png',
        buffer:
          label === '文件'
            ? Buffer.from('隔离附件验证')
            : Buffer.from(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jD1sAAAAASUVORK5CYII=',
                'base64'
              )
      });
      const response = await result;
      if (!response.ok()) {
        await page.locator('.agent-home-attachment.is-error').waitFor();
        assert.equal(await input.inputValue(), '保留这份草稿');
        await page.screenshot({ path: join(evidence, 'attachment-failure.png') });
        report.checks.push('failed upload remains visible and preserves draft');
      }
      assert.equal(response.status(), 201, await response.text());
      await page.locator('.agent-home-attachment.is-error').waitFor({ state: 'hidden' });
      assert.equal(await input.inputValue(), '保留这份草稿');
      report.checks.push(`${label}: distinct picker and real isolated attachment upload`);
    }
  if (!uiOnly) {
    await page.reload();
    await input.waitFor();
    await page.waitForFunction(
      () => document.querySelectorAll('.agent-home-attachment').length === 3
    );
    report.attachmentPersistenceVerified = true;
    report.checks.push('three attachments restore after reload');
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await trigger.click();
  await menu.getByRole('option', { name: /^附件/ }).waitFor();
  assert.equal(
    await menu.getAttribute('class').then((value) => value.includes('is-mobile-add')),
    false
  );
  await page.screenshot({ path: join(evidence, 'desktop.png') });
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = String(error?.stack || error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

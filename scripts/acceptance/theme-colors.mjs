// Current-workspace desktop UI with disposable SQLite, attachments, cookie and keychain.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { electronBinary } from '../lib/electron-binary.mjs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, chromium } from 'playwright';
import { allocateLoopbackPort } from '../../apps/desktop/dist/config-bootstrap.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-theme-colors-'));
const data = join(root, 'data');
const evidence = resolve('.local/theme-colors-acceptance');
const report = {
  isolated: true,
  installedPackage: false,
  checks: [],
  pageErrors: [],
  passed: false,
  cleaned: false
};
let host, page, browser;
try {
  await mkdir(data, { recursive: true });
  await mkdir(evidence, { recursive: true });
  const port = await allocateLoopbackPort();
  const origin = `http://127.0.0.1:${port}`;
  const config = (await readFile('apps/desktop/resources/config.desktop.yaml', 'utf8'))
    .replaceAll('{{port}}', String(port))
    .replaceAll('{{dataRoot}}', data)
    .replace('cookieName: keeco_desktop', 'cookieName: keeco_theme_colors_acceptance');
  await writeFile(
    join(data, 'config.yaml'),
    config + '\ndev:\n  ui:\n    upstream: http://127.0.0.1:5173\n',
    { mode: 0o600 }
  );
  const launch = () =>
    _electron.launch({
      executablePath: electronBinary(),
      args: [
        resolve('apps/desktop'),
        `--user-data-dir=${join(root, 'browser')}`,
        '--data-root',
        data,
        '--node-binary',
        process.execPath,
        '--no-tray',
        '--acceptance',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding'
      ],
      env: { ...process.env, NODE_OPTIONS: '', ELECTRON_RUN_AS_NODE: '' },
      timeout: 60000
    });
  host = await launch();
  page = await host.firstWindow();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (error) => report.pageErrors.push(String(error)));
  await page.waitForURL((url) => url.origin === origin, { timeout: 60000 });
  await page.goto(origin + '/settings?section=appearance');
  await page.getByRole('combobox', { name: '色彩主题', exact: true }).waitFor();
  await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 940));
  const choose = async (name, option) => {
    const control = page.getByRole('combobox', { name, exact: true });
    await control.click();
    const listId = await control.getAttribute('aria-controls');
    const dropdown = page
      .locator(`[id="${listId}"]`)
      .locator('xpath=ancestor::div[contains(@class, "ant-select-dropdown")][1]');
    await dropdown
      .locator('.ant-select-item-option-content')
      .filter({ hasText: new RegExp(`^${option}$`) })
      .click();
    await dropdown.waitFor({ state: 'hidden' });
  };
  const labels = JSON.parse(await readFile('src/client/shared/locales/zh-CN.json', 'utf8')).theme
    .packages;
  assert.equal(labels.default.name, '蓝色');
  report.colors = [];
  browser = await chromium.launch({ headless: true });
  const nativePage = page;
  for (const [surface, width] of [
    ['desktop', 1280],
    ['web', 1280],
    ['mobile-web', 390]
  ]) {
    let context;
    if (surface === 'desktop') page = nativePage;
    else {
      context = await browser.newContext({
        viewport: { width, height: 940 },
        hasTouch: width === 390
      });
      page = await context.newPage();
      page.on('pageerror', (error) => report.pageErrors.push(String(error)));
      const response = await page.request.post(origin + '/api/v1/auth/local-default', {
        headers: { origin, 'x-keeco-local-bootstrap': '1' },
        data: {}
      });
      assert.equal(response.status(), 200);
    }
    await page.goto(origin + (width === 390 ? '/settings' : '/settings?section=appearance'));
    await page.getByRole('combobox', { name: '色彩主题', exact: true }).waitFor();
    for (const mode of ['light', 'dark']) {
      if (width === 390) await choose('主题模式', mode === 'light' ? '明亮' : '暗色');
      else
        await page
          .getByRole('button', { name: mode === 'light' ? '明亮' : '暗色', exact: true })
          .click();
      const options = await page.evaluate(async (mode) => {
        const theme = await import('/shared/theme.ts');
        return theme
          .listThemePackagesForMode(mode)
          .map((id) => ({ id, primary: theme.getThemeHalf(id, mode).semanticBases.primary }));
      }, mode);
      for (const { id, primary } of options) {
        await choose('色彩主题', labels[id].name);
        await page.waitForFunction(
          (expected) =>
            globalThis.document.documentElement.style.getPropertyValue('--app-primary') ===
            expected,
          primary
        );
        const swatch = page.locator('.ant-select .tlaic-appearance-color-option > span').first();
        const color = await swatch.evaluate(
          (el) => globalThis.getComputedStyle(el).backgroundColor
        );
        const rgb = primary
          .slice(1)
          .match(/../g)
          .map((x) => parseInt(x, 16));
        assert.equal(color, `rgb(${rgb.join(', ')})`, `${surface}/${mode}/${id}`);
        report.colors.push({ surface, mode, id, label: labels[id].name, primary, swatch: color });
        if (id === 'default')
          await page.screenshot({
            path: join(evidence, `${surface}-${mode}.png`),
            animations: 'disabled'
          });
      }
      await choose('色彩主题', '自定义颜色');
      await page.getByRole('textbox', { name: '主题颜色 HEX 值' }).fill('#7c3aed');
      await page.getByRole('textbox', { name: '主题颜色 HEX 值' }).press('Tab');
      await page.reload();
      await page.getByRole('textbox', { name: '主题颜色 HEX 值' }).waitFor();
      assert.equal(
        await page.getByRole('textbox', { name: '主题颜色 HEX 值' }).inputValue(),
        '#7c3aed'
      );
      await page.waitForFunction(
        () =>
          globalThis.document.documentElement.style.getPropertyValue('--app-primary') === '#7c3aed'
      );
      report.checks.push(
        `${surface}/${mode}: custom purple saved, restored and applied after reload`
      );
    }
    await context?.close();
  }

  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error.stack;
  await page?.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  const name = `KeeCo Acceptance ${createHash('sha256').update(data).digest('hex').slice(0, 16)}`;
  const removed = spawnSync('security', ['delete-generic-password', '-s', `${name} Safe Storage`]);
  report.cleaned = removed.status === 0 || removed.status === 44;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(
    JSON.stringify({
      passed: report.passed,
      cleaned: report.cleaned,
      colorChecks: report.colors?.length,
      checks: report.checks,
      pageErrors: report.pageErrors,
      error: report.error
    })
  );
}

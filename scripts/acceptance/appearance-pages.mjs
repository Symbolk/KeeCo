import { auditAppearancePages } from './appearance-pages-checks.mjs';
// Current-workspace desktop UI with disposable SQLite, attachments, cookie and keychain.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';
import { allocateLoopbackPort } from '../../apps/desktop/dist/config-bootstrap.js';
const require = createRequire(import.meta.url);
const root = await mkdtemp(join(tmpdir(), 'keeco-appearance-pages-'));
const data = join(root, 'data');
const evidence = resolve('.local/appearance-pages-acceptance');
const report = {
  isolated: true,
  installedPackage: false,
  checks: [],
  pageErrors: [],
  passed: false,
  cleaned: false
};
let host, page;
try {
  await mkdir(data, { recursive: true });
  await mkdir(evidence, { recursive: true });
  const port = await allocateLoopbackPort();
  const origin = `http://127.0.0.1:${port}`;
  const config = (await readFile('apps/desktop/resources/config.desktop.yaml', 'utf8'))
    .replaceAll('{{port}}', String(port))
    .replaceAll('{{dataRoot}}', data)
    .replace('cookieName: keeco_desktop', 'cookieName: keeco_appearance_acceptance');
  await writeFile(
    join(data, 'config.yaml'),
    config + '\ndev:\n  ui:\n    upstream: http://127.0.0.1:5173\n',
    { mode: 0o600 }
  );
  const launch = () =>
    _electron.launch({
      executablePath: require('electron'),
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
  await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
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
  };
  await auditAppearancePages({ page, choose, origin, evidence, report });
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error.stack;
  await page?.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await host?.close();
  await rm(root, { recursive: true, force: true });
  const name = `KeeCo Acceptance ${createHash('sha256').update(data).digest('hex').slice(0, 16)}`;
  const removed = spawnSync('security', ['delete-generic-password', '-s', `${name} Safe Storage`]);
  report.cleaned = removed.status === 0 || removed.status === 44;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}

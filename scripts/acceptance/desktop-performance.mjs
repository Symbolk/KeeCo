import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, copyFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { _electron } from 'playwright';

const root = await mkdtemp(join(tmpdir(), 'keeco-desktop-metrics-'));
const evidence = resolve('.local/personal-experience-20261019');
await mkdir(evidence, { recursive: true });
const report = { isolated: true, checks: [], cleaned: false };
let desktop;
try {
  await copyFile('apps/desktop/src/preload.cjs', 'apps/desktop/dist/preload.cjs');
  desktop = await _electron.launch({
    args: [
      `--user-data-dir=${join(root, 'browser')}`,
      resolve('apps/desktop'),
      '--data-root',
      join(root, 'data'),
      '--node-binary',
      process.execPath,
      '--no-tray',
      '--acceptance'
    ],
    timeout: 60000
  });
  const userData = await desktop.evaluate(({ app }) => app.getPath('userData'));
  assert.equal(await realpath(userData), await realpath(join(root, 'browser')));
  const page = await desktop.firstWindow();
  await page.waitForURL((url) => url.protocol === 'http:', { timeout: 60000 });
  const origin = new URL(page.url()).origin;
  await page.goto(origin + '/settings?section=performance', { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: '桌面界面', exact: true }).waitFor({ timeout: 20000 });
  await page.waitForTimeout(11000);
  assert.equal(await page.getByRole('dialog').count(), 0, 'Model setup must not cover settings');
  const metrics = await page.evaluate(() => globalThis.keecoHost.getPerformance());
  assert.ok(metrics.processCount >= 2 && metrics.memoryBytes > 0 && metrics.cpuPercent >= 0);
  report.metrics = metrics;
  report.checks.push('native_electron_sender_guarded_metrics');
  await page.screenshot({ path: join(evidence, 'native-desktop-performance.png'), fullPage: true });
  report.checks.push('native_settings_rendered');
} catch (error) {
  report.failure = error.stack;
  process.exitCode = 1;
  console.error(error.message);
} finally {
  await desktop?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'desktop-report.json'), JSON.stringify(report, null, 2));
}

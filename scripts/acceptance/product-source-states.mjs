/* global document, innerWidth */
// Isolated source metadata fixtures exercise the real UI/store, not a calendar
// provider, model or ASR. No inference response or upstream sync is substituted.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
import { allocateLoopbackPort } from '../../apps/desktop/dist/config-bootstrap.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-source-states-'));
const evidence = resolve(process.argv[2] ?? '.local/product-source-states');
await mkdir(evidence, { recursive: true });
const report = {
  passed: false,
  cleaned: false,
  modelCalls: 0,
  actualProviderSync: false,
  checks: [],
  pageErrors: []
};
let host, browser;
try {
  const port = await allocateLoopbackPort(),
    origin = `http://127.0.0.1:${port}`;
  const key = randomBytes(32),
    cookieName = `source_states_${process.pid}`;
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: { mode: 'local-default', localOrigin: origin, cookieName },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      hostKey: {
        id: 'isolated-source-states',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated-source-states', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  const login = await host.accounts.localDefault({ ip: null, userAgent: 'isolated-source-states' });
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addCookies([{ name: cookieName, value: login.login.token, url: origin }]);
  const response = await context.request.post(origin + '/api/v1/meeting-agenda', {
    headers: { origin },
    data: { action: 'create-source', provider: 'feishu', label: '隔离状态日历' }
  });
  assert.equal(response.status(), 200, await response.text());
  const { source } = await response.json();
  const setSource = async (fields) => {
    // The row is created by its owner API. Only this temporary row is changed.
    await host.runtime.context.sqliteDatabase.query(
      'UPDATE meeting_agenda_sources SET body=? WHERE id=?',
      [JSON.stringify({ ...source, ...fields }), source.id]
    );
  };
  const page = await context.newPage();
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  const lastSyncedAt = '2026-10-28T08:00:00.000Z';
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await setSource({ connection: 'connected' });
    await page.goto(origin + '/session/agenda?tab=sources');
    const row = page.locator('.meeting-agenda-source-row').filter({ hasText: '隔离状态日历' });
    await row.getByText('尚未完成首次同步', { exact: true }).waitFor();
    assert.equal(await row.getByText('已同步', { exact: true }).count(), 0);
    await setSource({ connection: 'connected', lastSyncedAt });
    await page.reload();
    await row.getByText('已同步', { exact: true }).waitFor();
    assert.equal(await row.locator('time').getAttribute('datetime'), lastSyncedAt);
    await setSource({
      connection: 'error',
      lastSyncedAt,
      syncErrorKind: 'authorization',
      syncError: '日历授权已过期，请重新连接。'
    });
    await page.reload();
    await row.getByText('未同步', { exact: true }).waitFor();
    await row.getByText('日历授权已过期，请重新连接。', { exact: true }).waitFor();
    assert.equal(await row.getByText('已同步', { exact: true }).count(), 0);
    assert.equal(await row.locator('time').getAttribute('datetime'), lastSyncedAt);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: join(evidence, `source-failure-${width}.png`) });
    await row.getByRole('button', { name: '重新连接', exact: true }).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('dialog').waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    report.checks.push(
      `connection-not-sync; last-success-retained; failure-reason; keyboard-reconnect; no-overflow-${width}`
    );
  }
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = String(error.stack ?? error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}

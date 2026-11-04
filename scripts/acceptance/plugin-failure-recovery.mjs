// Real installation failures and recovery in disposable personal-local state. No model calls.
/* global document, innerWidth */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
import { fileDigestMcp } from '../../tests/helpers/file-digest-mcp.ts';

const root = await mkdtemp(join(tmpdir(), 'keeco-plugin-failure-'));
const evidence = resolve(process.argv[2] ?? '.local/plugin-failure-recovery');
const report = { passed: false, cleaned: false, modelCalls: false, checks: [], pageErrors: [] };
const failures = [];
let host, peer, browser, page;
await mkdir(evidence, { recursive: true });
try {
  await writeFile(join(root, 'material.bin'), randomBytes(300));
  peer = await fileDigestMcp(root);
  const peerUrl = peer.url,
    peerPort = Number(new URL(peerUrl).port);
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`,
    key = randomBytes(32),
    cookieName = `plugin_failure_${process.pid}`;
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
      admissionRuns: true,
      hostKey: {
        id: 'plugin-failure',
        state: async () => 'available',
        current: async () => ({ keyId: 'plugin-failure', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  const login = await host.accounts.localDefault({
    ip: '127.0.0.1',
    userAgent: 'isolated-plugin-failure'
  });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addCookies([{ name: cookieName, value: login.login.token, url: origin }]);
  const api = async (path, data) => {
    const response =
      data === undefined
        ? await context.request.get(origin + path)
        : await context.request.post(origin + path, { headers: { origin }, data });
    assert.ok(response.ok(), `${path}: ${response.status()} ${await response.text()}`);
    return response.json();
  };
  const imported = await api('/api/v1/standard-plugins/imports', {
    idempotencyKey: 'failure-import',
    files: [
      {
        path: 'plugin.json',
        contentBase64: Buffer.from(
          JSON.stringify({
            $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
            name: 'recovery-check',
            version: '1.0.0'
          })
        ).toString('base64')
      },
      {
        path: 'mcp.json',
        contentBase64: Buffer.from(
          JSON.stringify({
            $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
            mcpServers: { files: { type: 'streamable-http', url: peerUrl } }
          })
        ).toString('base64')
      }
    ]
  });
  page = await context.newPage();
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.goto(origin + '/market/plugins?keyword=recovery-check');
  await page.getByRole('tab', { name: '浏览', exact: true }).click();
  await page.getByRole('button', { name: /recovery-check/ }).click();
  await page.getByRole('button', { name: '安装', exact: true }).click();
  await page.getByText('插件已安装，尚未激活。').waitFor();
  await page.getByRole('button', { name: '管理', exact: true }).click();
  const management = page.getByRole('region', { name: '插件安装管理', exact: true });
  const installation = (await api('/api/v1/standard-plugins/installations')).find(
    (row) => row.revision.packageId === imported.revision.packageId
  ).installation;
  const endpoint = `/api/v1/standard-plugins/installations/${installation.id}`;
  const failEnable = async (reason) => {
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes(endpoint + '/enable') && r.request().method() === 'POST'
      ),
      management.getByRole('button', { name: '启用插件', exact: true }).click()
    ]);
    assert.equal(response.status(), 502);
    assert.deepEqual((await response.json()).error, { code: 'activation_failed', reason });
    const snapshot = await api(endpoint);
    assert.equal(snapshot.installation.lastError, reason);
    assert.equal(snapshot.control.phase, 'activation_failed');
    await management.getByRole('button', { name: '恢复安装', exact: true }).waitFor();
    await management.getByRole('button', { name: '恢复安装', exact: true }).click({ trial: true });
    await management.getByText('恢复安装会清理未完成的操作，不会自动启用插件。').waitFor();
  };
  const recover = async () => {
    await management.getByRole('button', { name: '恢复安装', exact: true }).click();
    await management
      .getByRole('button', { name: '恢复安装', exact: true })
      .waitFor({ state: 'hidden' });
    const snapshot = await api(endpoint);
    assert.equal(snapshot.installation.observedState, 'installed_disabled');
    assert.equal(snapshot.installation.lastError, null);
  };
  await failEnable('connection_approval_required');
  await management
    .getByText('此版本尚未获得连接授权。请先恢复安装，再保存连接授权并启用。')
    .waitFor();
  await page.screenshot({ path: join(evidence, 'approval-required-desktop.png') });
  await page.reload();
  await page.getByRole('button', { name: '管理', exact: true }).click();
  await management
    .getByText('此版本尚未获得连接授权。请先恢复安装，再保存连接授权并启用。')
    .waitFor();
  // Settled failures must not keep refreshing the whole management page.
  let reads = 0;
  const count = (request) => {
    if (new URL(request.url()).pathname === '/api/v1/standard-plugins/installations') reads++;
  };
  page.on('request', count);
  await delay(3300);
  page.off('request', count);
  assert.equal(reads, 0);
  await recover();
  report.checks.push(
    'actual missing approval: safe HTTP and persisted reason, refresh retains diagnosis, failure stops polling, recovery uses refreshed control version and does not enable'
  );

  await page.getByLabel('files 允许的 IP 地址').fill('127.0.0.1');
  await page.getByLabel('files 允许的工具名').fill('file_digest');
  await page.getByRole('checkbox', { name: '允许访问私有网络' }).check();
  await page.getByRole('button', { name: '保存连接授权' }).click();
  await page.getByText('连接已授权', { exact: true }).waitFor();
  await peer.close();
  peer = undefined;
  await failEnable('connection_failed');
  await management
    .getByText('无法连接插件服务或启动插件程序。请检查服务和程序配置，恢复安装后再启用。')
    .waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(evidence, 'connection-failed-390.png') });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  const recovery = management.getByRole('button', { name: '恢复安装', exact: true });
  await recovery.focus();
  await page.keyboard.press('Enter');
  await recovery.waitFor({ state: 'hidden' });
  assert.equal((await api(endpoint)).installation.observedState, 'installed_disabled');
  peer = await fileDigestMcp(root, peerPort);
  await management.getByRole('button', { name: '启用插件', exact: true }).click();
  await management.getByRole('button', { name: '停用插件', exact: true }).waitFor();
  assert.equal((await api(endpoint)).installation.observedState, 'active');
  assert.equal((await api(endpoint)).installation.lastError, null);
  await page.reload();
  await page.getByRole('button', { name: '管理', exact: true }).click();
  await management.getByRole('button', { name: '停用插件', exact: true }).waitFor();
  assert.equal(await management.getByRole('alert').count(), 0);
  await page.screenshot({ path: join(evidence, 'recovered-enabled-390.png') });
  report.checks.push(
    'actual closed SDK endpoint: connection failure preserved, 390px and keyboard recovery, service restart at same approved address enables successfully without reinstalling or reauthorizing'
  );
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  failures.push(error);
  await page?.screenshot({ path: join(evidence, 'failed.png') }).catch(() => {});
} finally {
  const failuresBeforeCleanup = failures.length;
  for (const close of [
    () => browser?.close(),
    () => host?.close(),
    () => peer?.close(),
    () => rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 })
  ]) {
    try {
      await close();
    } catch (error) {
      failures.push(error);
    }
  }
  report.cleaned = failures.length === failuresBeforeCleanup;
  if (failures.length) {
    report.passed = false;
    report.errors = failures.map((error) => error.stack ?? String(error));
    process.exitCode = 1;
  }
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

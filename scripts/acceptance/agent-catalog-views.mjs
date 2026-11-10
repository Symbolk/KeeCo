// UI and real persistence only; no model calls or model substitutes.
/* global document, innerWidth */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const evidence = resolve(process.argv[2] ?? '.local/agent-catalog-views');
await mkdir(evidence, { recursive: true });
// Keep shutdown supervision outside the host event loop: a synchronous disposer
// must not prevent removal of this run's isolated database and attachments.
if (!process.env.KEECO_AGENT_CATALOG_UI_CHILD) {
  const child = fork(fileURLToPath(import.meta.url), process.argv.slice(2), {
    env: { ...process.env, KEECO_AGENT_CATALOG_UI_CHILD: '1' },
    stdio: ['inherit', 'inherit', 'inherit', 'ipc']
  });
  let finished, teardownTimer;
  child.on('message', (message) => {
    finished = message;
    teardownTimer = setTimeout(() => child.kill('SIGTERM'), 10000);
  });
  const outcome = await new Promise((done) =>
    child.once('exit', (code, signal) => done({ code, signal }))
  );
  clearTimeout(teardownTimer);
  if (!finished) throw new Error('UI acceptance exited before reporting its result');
  await rm(finished.root, { recursive: true, force: true });
  finished.report.cleaned = true;
  if (outcome.signal) finished.report.shutdownForced = outcome.signal;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(finished.report, null, 2));
  console.log(JSON.stringify(finished.report));
  process.exit(finished.report.passed ? 0 : 1);
}
const root = await mkdtemp(join(tmpdir(), 'keeco-agent-catalog-views-'));
let host, browser, page;
const report = { passed: false, cleaned: false, modelCalls: false, checks: [], pageErrors: [] };
try {
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`,
    key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `agent_catalog_ui_${process.pid}`
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'agent-catalog-views',
        state: async () => 'available',
        current: async () => ({ keyId: 'agent-catalog-views', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const boot = await context.request.post(origin + '/api/v1/auth/local-default', {
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(boot.status(), 200);
  const api = async (path, data) => {
    const response =
      data === undefined
        ? await context.request.get(origin + path)
        : await context.request.post(origin + path, { headers: { origin }, data });
    assert(
      [200, 201].includes(response.status()),
      `${path}: ${response.status()} ${await response.text()}`
    );
    return response.json();
  };
  // A catalog definition, not a scripted model: publish through actual admission
  // and installation APIs without submitting any execution or model request.
  const created = await api('/api/v1/agents', {
    name: '目录验收助手',
    spec: {
      apiVersion: 'agent.tlaic.io/v1alpha1',
      kind: 'Agent',
      metadata: { key: 'catalog-acceptance', name: '目录验收助手' },
      instructions: { system: 'Help with authorized work.' },
      executionRequirements: {
        deploymentTarget: 'platform',
        networkPolicy: 'isolated',
        sandboxProvider: ''
      },
      graph: { nodes: [], controlEdges: [] },
      triggerContract: { triggers: [{ id: 'chat', kind: 'conversation' }] }
    }
  });
  const built = await api('/api/v1/agents/candidates/build?agentId=' + created.id, {
    expectedDraftVersion: 1,
    idempotencyKey: 'catalog-publication',
    source: { kind: 'native', version: 'native/v1', native: {} }
  });
  const admitted = await api(
    '/api/v1/agents/candidates/admission-decisions?agentId=' +
      created.id +
      '&candidateId=' +
      built.candidate.id,
    {}
  );
  const release = await api('/api/v1/agents/releases?agentId=' + created.id, {
    revisionId: admitted.revision.id,
    channel: 'stable'
  });
  await api('/api/v1/agent-installations', { agentId: created.id, releaseId: release.id });
  const inventory = await api('/api/v1/external-agents?view=installation');
  const native = await api('/api/self/v1/agent-center/agents');
  assert(
    native.data.some((agent) => agent.id === created.id),
    'real installed native entry is visible'
  );
  report.nativeCount = native.data.length;
  report.installedProviders = inventory.agents
    .filter((agent) => agent.installed)
    .map((agent) => agent.provider);
  page = await context.newPage();
  report.inventoryRequests = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/v1/external-agents')
      report.inventoryRequests.push({
        at: Date.now(),
        query: url.search,
        method: request.method()
      });
  });
  page.setDefaultTimeout(25000);
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.goto(origin + '/market/agents');
  const search = page.getByRole('searchbox', { name: '搜索智能体', exact: true });
  await search.waitFor();
  await page.getByRole('link', { name: /目录验收助手/ }).waitFor();
  const external = page.getByRole('region', { name: '本地智能体', exact: true });
  await external.waitFor();
  await external.getByRole('button', { name: '重新扫描', exact: true }).waitFor();
  assert.equal(
    await page.getByRole('tab', { name: '已安装', exact: true }).getAttribute('aria-selected'),
    'true'
  );
  await page.waitForFunction(
    (count) => document.querySelectorAll('.external-agent-row').length === count,
    report.installedProviders.length
  );
  assert.equal(await page.getByRole('searchbox').count(), 1);
  for (const agent of inventory.agents.filter((agent) => agent.installed)) {
    await external.getByRole('button', { name: agent.name + '，已安装', exact: true }).waitFor();
  }
  assert.equal(await page.getByText('本机暂无已安装的智能体', { exact: true }).count(), 0);
  await page.screenshot({ path: join(evidence, 'installed-desktop.png'), animations: 'disabled' });
  await page.getByRole('tab', { name: '浏览', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(
    (count) => document.querySelectorAll('.external-agent-row').length === count,
    inventory.agents.length
  );
  assert.equal(await page.getByRole('searchbox').count(), 1);
  const first = inventory.agents.find((agent) => agent.installed) ?? inventory.agents[0];
  assert(first, 'host exposes a real inventory');
  await search.fill(first.name);
  await page.getByRole('tab', { name: '已安装', exact: true }).click();
  assert.equal(await search.inputValue(), first.name);
  await page.reload();
  await search.waitFor();
  assert.equal(await search.inputValue(), first.name);
  assert.equal(
    await page.getByRole('tab', { name: '已安装', exact: true }).getAttribute('aria-selected'),
    'true'
  );
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true
    );
    await page.screenshot({
      path: join(evidence, 'installed-' + width + '.png'),
      animations: 'disabled'
    });
  }
  report.checks.push(
    'real host inventory: installed native and external sources, browse includes discovered uninstalled providers, one search, view/search reload and narrow layouts'
  );
  const inventoryRoute = (url) =>
    url.pathname === '/api/v1/external-agents' && url.searchParams.get('view') === 'installation';
  report.inventoryFaults = 0;
  await context.route(inventoryRoute, (route) => {
    report.inventoryFaults++;
    return route.fulfill({
      status: 503,
      json: { error: { code: 'UNAVAILABLE', message: 'isolated inventory read failure' } }
    });
  });
  await external.getByRole('button', { name: '重新扫描', exact: true }).click();
  await external.getByRole('alert').waitFor({ timeout: 45000 });
  assert.equal(await external.locator('.external-agent-row').count(), 0);
  await context.unroute(inventoryRoute);
  await external.getByRole('button', { name: '重新扫描', exact: true }).click();
  await external.getByRole('alert').waitFor({ state: 'hidden' });
  await search.fill('');
  await page.waitForFunction(
    (count) => document.querySelectorAll('.external-agent-row').length === count,
    report.installedProviders.length
  );
  report.checks.push(
    'inventory failure is visible and a real rescan restores the catalog; no agent execution or model calls'
  );
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  console.error(report.error);
  await page?.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  process.send?.({ root, report });
  host?.app.server.closeAllConnections();
  await host?.close();
}

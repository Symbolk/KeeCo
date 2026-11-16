// Actual Cordis owners, SQLite persistence and browser projections. No model calls or model doubles.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { createServer as createViteServer } from 'vite';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
import { allocateLoopbackPort } from '../../apps/desktop/dist/config-bootstrap.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-runtime-projection-'));
const evidence = resolve(process.argv[2] ?? '.local/runtime-projection');
const report = {
  passed: false,
  cleaned: false,
  isolated: true,
  modelCalls: 0,
  checks: [],
  pageErrors: []
};
let host, browser, page, vite;
await mkdir(evidence, { recursive: true });
try {
  vite = await createViteServer({
    root: resolve('src/client'),
    configFile: resolve('src/client/vite.config.ts'),
    cacheDir: join(root, 'vite'),
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }
  });
  await vite.listen();
  const port = await allocateLoopbackPort();
  const origin = `http://127.0.0.1:${port}`;
  const cookieName = `projection_${randomBytes(6).toString('hex')}`;
  const key = randomBytes(32);
  const config = configSchema.parse({
    server: { port },
    personal: {
      dataRoot: join(root, 'data'),
      externalAgents: {
        codex: null,
        claudeCode: null,
        opencode: null,
        zcode: null,
        workbuddy: null
      }
    },
    artifacts: { directory: join(root, 'attachments') },
    identity: { mode: 'local-default', localOrigin: origin, cookieName },
    logging: { level: 'error' },
    dev: { ui: { upstream: vite.resolvedUrls.local[0].replace(/\/$/, '') } }
  });
  const options = {
    admissionRuns: true,
    hostKey: {
      id: 'isolated-projection',
      state: async () => 'available',
      current: async () => ({ keyId: 'isolated-projection', key }),
      historical: async () => null,
      close: async () => {}
    }
  };
  host = await startPersonalLocal(config, options);
  const login = await host.accounts.localDefault({ ip: null, userAgent: 'isolated-projection' });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addCookies([{ name: cookieName, value: login.login.token, url: origin }]);
  const api = async (path, data, status = 200) => {
    const response =
      data === undefined
        ? await context.request.get(origin + path)
        : await context.request.post(origin + path, { headers: { origin }, data });
    assert.equal(response.status(), status, `${path}: ${await response.text()}`);
    return response.json();
  };
  const ui = async () => (await api('/api/v1/ui-plugins')).bindings;
  const controls = async () => (await api('/api/v1/runtime-plugins/controls')).entries;
  const change = async (key, enabled) => {
    const row = (await controls()).find((row) => row.key === key);
    assert.ok(row, key);
    return api('/api/v1/runtime-plugins/controls', {
      key,
      enabled,
      expectedRevision: row.revision,
      idempotencyKey: `projection:${key}:${row.revision}:${enabled}`
    });
  };
  const original = await ui();
  assert.deepEqual(original.map((row) => row.pluginKey).sort(), [
    'keeco.automation',
    'keeco.meeting',
    'keeco.memory',
    'keeco.model-routing'
  ]);
  assert.ok(original.every((row) => row.active && row.generation));
  assert.deepEqual(await ui(), original);
  assert.deepEqual((await controls()).map((row) => row.key).sort(), [
    'keeco.automation',
    'keeco.memory',
    'keeco.model-routing'
  ]);
  const rows = host.runtime.composition.snapshot();
  assert.ok(rows.find((row) => row.name === '@keeco/plugins/builtin/model-routing')?.active);
  assert.deepEqual(
    rows.flatMap((row) => (row.runtime?.ui ? [row.runtime.key] : [])).sort(),
    original.map((row) => row.pluginKey).sort()
  );
  report.checks.push('registered_owners_project_unique_ui_and_management_entries');
  page = await context.newPage();
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.goto(origin + '/memory/personal');
  await page.getByRole('link', { name: '个人记忆', exact: true }).click();
  await page.getByRole('button', { name: '添加记忆', exact: true }).waitFor();
  const scopes = await api('/api/v1/memory/scopes');
  const scope = { kind: 'personal', id: scopes.scopes.find((row) => row.kind === 'personal').id };
  await api('/api/v1/memory/document', {
    scope,
    commandId: 'projection-durable-memory',
    expectedRevision: 0,
    memory: { text: '保留此隔离验收的个人记忆。' },
    enabled: true,
    private: true
  });
  const memoryPath = `/api/v1/memory/document?kind=personal&id=${scope.id}`;
  const savedMemory = await api(memoryPath);
  await change('keeco.memory', false);
  await api('/api/v1/memory/scopes', undefined, 503);
  await page.getByText('插件已停用或暂不可用').waitFor();
  await page.getByRole('link', { name: '插件管理', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '插件管理', exact: true });
  await dialog.getByRole('button', { name: /记忆.*已停用/ }).click();
  await dialog.getByRole('button', { name: '启用', exact: true }).click();
  await dialog.getByText('已启用', { exact: true }).waitFor();
  assert.deepEqual(await api('/api/v1/memory/scopes'), scopes);
  assert.deepEqual(await api(memoryPath), savedMemory);
  const restored = await ui();
  for (const before of original) {
    const after = restored.find((row) => row.pluginKey === before.pluginKey);
    assert.ok(after.active);
    if (before.pluginKey === 'keeco.memory') assert.notEqual(after.generation, before.generation);
    else assert.equal(after.generation, before.generation);
  }
  await page.screenshot({ path: join(evidence, 'memory-restored.png') });
  report.checks.push('actual_memory_disposal_refuses_api_and_ui_recovers_through_management');
  const currentRouting = await api('/api/self/v1/models/routing');
  const routing = await api('/api/self/v1/models/routing', {
    ...currentRouting.settings,
    minimumSavingsRatio: 0.25
  });
  for (const row of await controls()) await change(row.key, false);
  await host.close();
  host = await startPersonalLocal(config, options);
  const restarted = await ui();
  assert.equal(restarted.find((row) => row.pluginKey === 'keeco.meeting').active, true);
  assert.ok(
    restarted
      .filter((row) => row.pluginKey !== 'keeco.meeting')
      .every((row) => !row.active && row.generation === null)
  );
  assert.ok((await controls()).every((row) => row.status === 'disabled'));
  await api('/api/v1/memory/scopes', undefined, 503);
  await api('/api/self/v1/models/routing', undefined, 503);
  await api('/api/v1/automation-tasks', undefined, 503);
  for (const row of await controls()) await change(row.key, true);
  assert.deepEqual(await api('/api/v1/memory/scopes'), scopes);
  assert.deepEqual(await api(memoryPath), savedMemory);
  assert.deepEqual(await api('/api/self/v1/models/routing'), routing);
  await api('/api/v1/automation-tasks');
  const final = await ui();
  assert.ok(final.every((row) => row.active));
  assert.ok(
    final.every(
      (row) =>
        row.generation !== original.find((before) => before.pluginKey === row.pluginKey).generation
    )
  );
  report.checks.push(
    'restart_preserves_disabled_intent_memory_content_and_saved_routing_preferences_then_restores_new_owners'
  );
  const anonymous = await browser.newContext();
  for (const path of ['/api/v1/ui-plugins', '/api/v1/runtime-plugins/controls'])
    assert.equal((await anonymous.request.get(origin + path)).status(), 401);
  await anonymous.close();
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  await page?.screenshot({ path: join(evidence, 'failed.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await vite?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}

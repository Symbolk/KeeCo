import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import { loopbackPeer } from './fixtures/mcp-installed/helpers.js';

let inspectedPage: import('playwright').Page | undefined;
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  const failures: unknown[] = [];
  try {
    if (inspectedPage && !inspectedPage.isClosed()) {
      await mkdir('.local/harness-system-audit', { recursive: true });
      await inspectedPage.screenshot({
        path: '.local/harness-system-audit/sqlite-mcp-browser-latest.png',
        fullPage: true
      });
      await writeFile(
        '.local/harness-system-audit/sqlite-mcp-browser-latest.txt',
        await inspectedPage.locator('body').innerText()
      );
    }
  } catch (error) {
    failures.push(error);
  } finally {
    inspectedPage = undefined;
    for (const close of cleanup.splice(0).reverse()) {
      try {
        await close();
      } catch (error) {
        failures.push(error);
      }
    }
  }
  if (failures.length) throw new AggregateError(failures, 'SQLite MCP test cleanup failed');
});

it('uses shared catalog, install plan, MCP approval and lifecycle on SQLite and resumes ownership after restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-standard-local-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const peer = await loopbackPeer();
  cleanup.push(() => peer.close());
  let nextOperation = 'echo';
  const modelRequests: unknown[] = [];
  const modelWire = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString());
    modelRequests.push(body);
    const tool = body.tools?.find(
      (t: {
        function: { description?: string; parameters?: { properties?: { value?: unknown } } };
      }) =>
        nextOperation === 'echo'
          ? t.function.description?.includes('Echo the value') &&
            t.function.parameters?.properties?.value
          : (t.function as { name?: string }).name?.endsWith('confirm')
    );
    const hasResult = body.messages?.some((m: { role: string }) => m.role === 'tool');
    if (!body.stream) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            { message: { role: 'assistant', content: '本地插件验收' }, finish_reason: 'stop' }
          ],
          usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }
        })
      );
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const delta =
      tool && !hasResult
        ? {
            tool_calls: [
              {
                index: 0,
                id: 'fixture-mcp-call',
                type: 'function',
                function: {
                  name: tool.function.name,
                  arguments: JSON.stringify(
                    nextOperation === 'echo' ? { value: 'isolated echo result' } : {}
                  )
                }
              }
            ]
          }
        : { content: 'MCP 会话调用已完成' };
    res.end(
      `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: tool && !hasResult ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 50, completion_tokens: 15, total_tokens: 65 } })}\n\ndata: [DONE]\n\n`
    );
  });
  await new Promise<void>((done) => modelWire.listen(0, '127.0.0.1', done));
  cleanup.push(async () => {
    modelWire.closeAllConnections();
    await new Promise<void>((done) => modelWire.close(() => done()));
  });
  const key = randomBytes(32);
  const socket = createServer();
  await new Promise<void>((done) => socket.listen(0, '127.0.0.1', done));
  const port = (socket.address() as { port: number }).port;
  await new Promise<void>((done) => socket.close(() => done()));
  const origin = `http://127.0.0.1:${port}`;
  const config = configSchema.parse({
    server: { port },
    dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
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
    identity: {
      mode: 'local-default',
      localOrigin: origin,
      cookieName: `mcp_${randomBytes(6).toString('hex')}`
    },
    logging: { level: 'silent' }
  });
  const options = {
    admissionRuns: true,
    hostKey: {
      id: 'isolated-mcp',
      state: async () => 'available' as const,
      current: async () => ({ keyId: 'isolated-mcp', key }),
      historical: async () => null,
      close: async () => {}
    }
  };
  let host = await startPersonalLocal(config, options);
  cleanup.push(() => host.close());
  const boot = await host.accounts.localDefault({ ip: '127.0.0.1', userAgent: 'isolated-mcp' });
  const headers = {
    host: `127.0.0.1:${port}`,
    origin,
    cookie: `${config.identity.cookieName}=${boot.login.token}`
  };
  const call = async (method: 'GET' | 'POST', url: string, payload?: unknown, expected = 200) => {
    const result = await host.app.inject({
      method,
      url,
      headers,
      ...(payload === undefined ? {} : { payload: payload as never })
    });
    expect(result.statusCode, result.body).toBe(expected);
    return result.json();
  };
  expect(
    (
      await host.app.inject({
        url: '/api/v1/mcp/approvals',
        headers: { host: headers.host, origin: headers.origin }
      })
    ).statusCode
  ).toBe(401);
  expect(await call('GET', '/api/v1/standard-plugins/capabilities')).toEqual({
    import: true,
    catalog: true
  });
  const files = [
    {
      path: 'plugin.json',
      contentBase64: Buffer.from(
        JSON.stringify({
          $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
          name: 'local-echo',
          version: '1.0.0'
        })
      ).toString('base64')
    },
    {
      path: 'mcp.json',
      contentBase64: Buffer.from(
        JSON.stringify({
          $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
          mcpServers: { remote: { type: 'streamable-http', url: peer.url } }
        })
      ).toString('base64')
    }
  ];
  const imported = await call('POST', '/api/v1/standard-plugins/imports', {
    idempotencyKey: 'local-import',
    files
  });
  const entry = await call(
    'GET',
    '/api/v1/plugin-market/catalog/entry?sourceNamespace=agent-plugins&packageKey=local-echo'
  );
  expect(entry.found).toBe(true);
  const plan = await call('POST', '/api/v1/plugin-market/install-previews', {
    sourceNamespace: 'agent-plugins',
    packageKey: 'local-echo',
    releaseDigest: entry.document.release.releaseDigest
  });
  expect(plan.blockers).toEqual([]);
  const installedResponse = await host.app.inject({
    method: 'POST',
    url: '/api/v1/plugin-market/installations',
    headers: { ...headers, 'idempotency-key': 'install-local' },
    payload: { planRef: plan.planRef, planDigest: plan.planDigest, scope: { kind: 'tenant' } }
  });
  expect(installedResponse.statusCode, installedResponse.body).toBe(200);
  const id = installedResponse.json().installationHandle as string;
  await call('GET', `/api/v1/standard-plugins/installations/${id}`);
  await call(
    'POST',
    '/api/v1/mcp/approvals',
    {
      installationId: id,
      componentId: 'mcp:remote',
      packageDigest: imported.revision.digest,
      expectedRevision: null,
      url: peer.url,
      addresses: ['127.0.0.1'],
      allowPrivateNetwork: true,
      tools: ['echo', 'confirm'],
      headers: { Authorization: 'Bearer isolated-secret' }
    },
    201
  );
  const approvals = await call('GET', '/api/v1/mcp/approvals');
  expect(JSON.stringify(approvals)).not.toContain('isolated-secret');
  const activate = () =>
    host.app.inject({
      method: 'POST',
      url: '/api/v1/plugin-market/activations',
      headers: { ...headers, 'idempotency-key': 'local-enable' },
      payload: { installationHandle: id }
    });
  const activated = await activate();
  expect(activated.statusCode, activated.body).toBe(200);
  expect(activated.json().state).toBe('succeeded');
  let snapshot = await call('GET', `/api/v1/standard-plugins/installations/${id}`);
  expect(snapshot.installation.observedState).toBe('active');
  let catalog = await call('GET', '/api/v1/session-plugins');
  expect(
    catalog.items.some(
      (item: { selection?: { installationId?: string } }) => item.selection?.installationId === id
    )
  ).toBe(true);
  const ownedBefore = peer.lists;
  await host.close();
  host = await startPersonalLocal(config, options);
  expect(peer.lists).toBeGreaterThan(ownedBefore);
  const replayed = await activate();
  expect(replayed.statusCode, replayed.body).toBe(200);
  expect(replayed.json()).toMatchObject({
    reused: true,
    operationHandle: activated.json().operationHandle
  });
  const installReplay = await host.app.inject({
    method: 'POST',
    url: '/api/v1/plugin-market/installations',
    headers: { ...headers, 'idempotency-key': 'install-local' },
    payload: { planRef: plan.planRef, planDigest: plan.planDigest, scope: { kind: 'tenant' } }
  });
  expect(installReplay.statusCode, installReplay.body).toBe(200);
  expect(installReplay.json().installationHandle).toBe(id);
  catalog = await call('GET', '/api/v1/session-plugins');
  expect(
    catalog.items.some(
      (item: { selection?: { installationId?: string } }) => item.selection?.installationId === id
    )
  ).toBe(true);
  const selected = catalog.items.find(
    (item: { selection?: { installationId?: string } }) => item.selection?.installationId === id
  ).selection;
  expect(selected.operations).toEqual(['mcp:remote#echo', 'mcp:remote#confirm']);
  await call('POST', '/api/v1/session-plugins/compose', { plugins: [selected] });
  const endpoint = modelWire.address();
  if (!endpoint || typeof endpoint === 'string') throw new Error('model port missing');
  const provider = await call(
    'POST',
    '/api/v1/model-providers?scope=own',
    {
      providerKey: 'isolated-mcp',
      name: '隔离模型',
      baseUrl: `http://127.0.0.1:${endpoint.port}/v1`,
      apiKey: 'isolated-model-key'
    },
    201
  );
  const model = await call(
    'POST',
    '/api/v1/models?scope=own',
    {
      providerId: provider.data.id,
      modelId: 'mcp-model',
      name: { zh: '隔离模型' },
      upstreamModelId: 'mcp-model',
      protocol: 'openai.chat'
    },
    201
  );
  await call('POST', '/api/self/v1/models/default', { defaultModelId: model.data.id });
  const permissions = await call('GET', '/api/v1/account/capability-authorizations');
  const capabilities = permissions.capabilities.filter((c: { id: string }) =>
    c.id.startsWith('mcp.')
  );
  expect(capabilities).toHaveLength(2);
  await call('POST', '/api/v1/account/capability-settings/batch', {
    enabled: true,
    items: capabilities.map(
      (capability: { id: string; settingsRevision: number; definitionDigest: string }) => ({
        capability: capability.id,
        revision: capability.settingsRevision,
        definitionDigest: capability.definitionDigest
      })
    )
  });
  const draft = await call('POST', '/api/v1/session-drafts', {}, 201);
  const submitted = await call(
    'POST',
    '/api/v1/session-inputs',
    {
      submissionToken: draft.submissionToken,
      kind: 'advance',
      text: '用插件 echo 返回 isolated echo result',
      plugins: [selected]
    },
    202
  );
  await expect
    .poll(
      async () => {
        const session = await call('GET', `/api/v1/sessions/${submitted.sessionId}`);
        const run = session.session.mainRunId
          ? await host.runs!.store.getRun(session.session.mainRunId)
          : null;
        return run?.status === 'failed' ? JSON.stringify(run) : run?.status;
      },
      { timeout: 20_000 }
    )
    .toBe('succeeded');
  expect(peer.calls).toEqual([{ name: 'echo', arguments: { value: 'isolated echo result' } }]);
  nextOperation = 'confirm';
  const confirmDraft = await call('POST', '/api/v1/session-drafts', {}, 201);
  const confirming = await call(
    'POST',
    '/api/v1/session-inputs',
    {
      submissionToken: confirmDraft.submissionToken,
      kind: 'advance',
      text: '用插件 confirm 确认',
      plugins: [selected]
    },
    202
  );
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true });
  cleanup.push(() => browser.close());
  const context = await browser.newContext();
  await context.addCookies([
    { name: config.identity.cookieName, value: boot.login.token, url: origin }
  ]);
  const page = await context.newPage();
  inspectedPage = page;
  await page.goto(`${origin}/session/${confirming.sessionId}`);
  await page.getByText('插件需要补充信息', { exact: true }).waitFor();
  await page.getByRole('combobox', { name: 'answer', exact: true }).click();
  await page.getByText('yes', { exact: true }).last().click();
  await page.getByRole('button', { name: '提交补充信息', exact: true }).click();
  await expect
    .poll(
      async () => {
        const session = await call('GET', `/api/v1/sessions/${confirming.sessionId}`);
        return (await host.runs!.store.getRun(session.session.mainRunId))?.status;
      },
      { timeout: 20_000 }
    )
    .toBe('succeeded');
  expect(peer.calls.map((c) => c.name)).toEqual(['echo', 'confirm', 'confirm']);
  await mkdir('.local/harness-system-audit', { recursive: true });
  await page.screenshot({
    path: '.local/harness-system-audit/sqlite-mcp-conversation-input.png',
    fullPage: true
  });
  inspectedPage = undefined;
  await browser.close();

  await host.close();
  host = await startPersonalLocal(config, options);
  expect(peer.calls).toHaveLength(3);
  await call(
    'POST',
    '/api/v1/session-plugins/compose',
    { plugins: [{ ...selected, controlVersion: selected.controlVersion + 1 }] },
    422
  );
  expect(modelRequests.length).toBeGreaterThan(1);
  await call('POST', '/api/v1/mcp/approvals/revoke', {
    installationId: id,
    componentId: 'mcp:remote',
    packageDigest: imported.revision.digest,
    expectedRevision: approvals.data[0].revision
  });
  catalog = await call('GET', '/api/v1/session-plugins');
  expect(
    catalog.items.find(
      (item: { cordisDocument?: { product: { packageKey: string } } }) =>
        item.cordisDocument?.product.packageKey === 'local-echo'
    )?.selection
  ).toBeUndefined();
  expect(peer.calls).toHaveLength(3);
  await call('POST', '/api/v1/session-plugins/compose', { plugins: [selected] }, 422);
  snapshot = await call('GET', `/api/v1/standard-plugins/installations/${id}`);
  await call('POST', `/api/v1/standard-plugins/installations/${id}/disable`, {
    expectedControlVersion: snapshot.installation.controlVersion
  });
  snapshot = await call('GET', `/api/v1/standard-plugins/installations/${id}`);
  expect((await activate()).json().reused).toBe(true);
  expect(
    (await call('GET', `/api/v1/standard-plugins/installations/${id}`)).installation.observedState
  ).toBe('installed_disabled');
  const nextFiles = files.map((file) =>
    file.path === 'plugin.json'
      ? {
          ...file,
          contentBase64: Buffer.from(
            JSON.stringify({
              $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
              name: 'local-echo',
              version: '2.0.0'
            })
          ).toString('base64')
        }
      : file
  );
  const next = await call('POST', '/api/v1/standard-plugins/imports', {
    idempotencyKey: 'local-import-v2',
    expectedHeadDigest: imported.revision.digest,
    files: nextFiles
  });
  const stale = await host.app.inject({
    method: 'POST',
    url: `/api/v1/standard-plugins/installations/${id}/upgrade`,
    headers,
    payload: { expectedControlVersion: 1, targetPackageId: next.revision.packageId }
  });
  expect(stale.statusCode).toBe(409);
  snapshot = await call('POST', `/api/v1/standard-plugins/installations/${id}/upgrade`, {
    expectedControlVersion: snapshot.installation.controlVersion,
    targetPackageId: next.revision.packageId
  });
  expect(snapshot.id).toBe(id);
  snapshot = await call('GET', `/api/v1/standard-plugins/installations/${id}`);
  await call(
    'POST',
    '/api/v1/mcp/approvals',
    {
      installationId: id,
      componentId: 'mcp:remote',
      packageDigest: next.revision.digest,
      expectedRevision: null,
      url: peer.url,
      addresses: ['127.0.0.1'],
      allowPrivateNetwork: true,
      tools: ['echo'],
      headers: {},
      preserveCredentials: true
    },
    409
  );
  await call(
    'POST',
    '/api/v1/mcp/approvals',
    {
      installationId: id,
      componentId: 'mcp:remote',
      packageDigest: next.revision.digest,
      expectedRevision: null,
      url: peer.url,
      addresses: ['127.0.0.1'],
      allowPrivateNetwork: true,
      tools: ['echo'],
      headers: {}
    },
    201
  );
  snapshot = await call('POST', `/api/v1/standard-plugins/installations/${id}/enable`, {
    expectedControlVersion: snapshot.installation.controlVersion
  });
  expect(snapshot.observedState).toBe('active');
  await call('POST', '/api/v1/session-plugins/compose', { plugins: [selected] }, 422);
  catalog = await call('GET', '/api/v1/plugin-market/catalog');
  expect(
    catalog.items.filter(
      (item: { product: { packageKey: string } }) => item.product.packageKey === 'local-echo'
    )
  ).toHaveLength(1);
  const foreign = await host.app.inject({
    url: '/api/v1/plugin-market/catalog?tenantId=foreign',
    headers
  });
  expect(foreign.statusCode).toBe(403);
}, 120_000);

it('manages an imported SQLite MCP plugin in the shared browser interface', async () => {
  const { chromium } = await import('playwright');

  const root = await mkdtemp(join(tmpdir(), 'keeco-mcp-browser-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const peer = await loopbackPeer();
  cleanup.push(() => peer.close());
  const socket = createServer();
  await new Promise<void>((done) => socket.listen(0, '127.0.0.1', done));
  const port = (socket.address() as { port: number }).port;
  await new Promise<void>((done) => socket.close(() => done()));
  const origin = `http://127.0.0.1:${port}`;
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
    identity: {
      mode: 'local-default',
      localOrigin: origin,
      cookieName: `mcp_ui_${randomBytes(6).toString('hex')}`
    },
    dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
    logging: { level: 'silent' }
  });
  const key = randomBytes(32);
  const host = await startPersonalLocal(config, {
    admissionRuns: true,
    hostKey: {
      id: 'isolated-browser',
      state: async () => 'available' as const,
      current: async () => ({ keyId: 'isolated-browser', key }),
      historical: async () => null,
      close: async () => {}
    }
  });
  cleanup.push(() => host.close());
  const boot = await host.accounts.localDefault({ ip: '127.0.0.1', userAgent: 'isolated-browser' });
  const browser = await chromium.launch({ headless: true });
  cleanup.push(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 1080 } });
  await context.addCookies([
    { name: config.identity.cookieName, value: boot.login.token, url: origin }
  ]);
  const page = await context.newPage();
  inspectedPage = page;

  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/market/plugins`);
  const skip = page.getByRole('button', { name: '先看看工作台', exact: true });
  await skip.waitFor();
  await skip.click();
  await page.getByRole('button', { name: '创建', exact: true }).click();
  await page.getByText('导入插件', { exact: true }).click();
  const directory = join(root, 'browser-echo');
  await mkdir(directory);
  await writeFile(
    join(directory, 'plugin.json'),
    JSON.stringify({
      $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
      name: 'browser-echo',
      version: '1.0.0'
    })
  );
  await writeFile(
    join(directory, 'mcp.json'),
    JSON.stringify({
      $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
      mcpServers: { remote: { type: 'streamable-http', url: peer.url } }
    })
  );
  await page.getByLabel('插件目录', { exact: true }).setInputFiles(directory);
  await page.getByRole('button', { name: '导入插件目录', exact: true }).click();
  await page.waitForURL(/\/market\/plugin\?.*browser-echo/);
  await page.getByRole('button', { name: '安装', exact: true }).click();
  await page.getByRole('button', { name: '确认安装', exact: true }).click();
  await page.getByRole('heading', { name: '安装与连接', exact: true }).waitFor();
  await page.getByRole('button', { name: '解析地址', exact: true }).click();
  await expect
    .poll(() => page.getByLabel('remote 允许的 IP 地址', { exact: true }).inputValue())
    .toBe('127.0.0.1');
  await page.getByLabel('允许访问私有网络', { exact: true }).check();
  await page.getByLabel('remote 允许的工具名', { exact: true }).fill('echo');
  await page
    .getByLabel('remote 连接凭据', { exact: true })
    .fill(JSON.stringify({ Authorization: 'Bearer browser-private' }));
  await page.getByRole('button', { name: '保存连接授权', exact: true }).click();
  await page.getByText('连接已授权', { exact: true }).waitFor();
  await page.getByRole('button', { name: '启用插件', exact: true }).click();
  await page.getByRole('button', { name: '停用插件', exact: true }).waitFor();
  expect(peer.authorization()).toBe('Bearer browser-private');
  await page.reload();
  await page.getByRole('button', { name: '停用插件', exact: true }).waitFor();
  expect(await page.getByLabel('remote 连接凭据', { exact: true }).inputValue()).toBe('');
  expect(await page.content()).not.toContain('browser-private');
  await page.getByRole('button', { name: '停用插件', exact: true }).click();
  await page.getByRole('button', { name: '启用插件', exact: true }).waitFor();
  await page.getByRole('button', { name: '保存连接授权', exact: true }).click();
  await expect
    .poll(async () => {
      const response = await page.request.get(`${origin}/api/v1/mcp/approvals`);
      return (await response.json()).data[0]?.revision;
    })
    .toBe(2);
  await page.getByRole('button', { name: '启用插件', exact: true }).click();
  await page.getByRole('button', { name: '停用插件', exact: true }).waitFor();
  expect(peer.authorization()).toBe('Bearer browser-private');
  await page.screenshot({
    path: '.local/harness-system-audit/sqlite-mcp-management.png',
    fullPage: true
  });
  await page.getByRole('button', { name: '撤销连接授权', exact: true }).click();
  await page.getByText('连接尚未授权或已撤销', { exact: true }).waitFor();
  const selection = await page.request.get(`${origin}/api/v1/session-plugins`);
  expect(
    (await selection.json()).items.find(
      (item: { cordisDocument?: { product: { packageKey: string } } }) =>
        item.cordisDocument?.product.packageKey === 'browser-echo'
    )?.selection
  ).toBeUndefined();
  await page.getByRole('button', { name: '停用插件', exact: true }).click();
  await page.getByRole('button', { name: '启用插件', exact: true }).waitFor();
  await page.getByRole('button', { name: '保存连接授权', exact: true }).click();
  await page.getByText('连接已授权', { exact: true }).waitFor();
  await page.getByRole('button', { name: '启用插件', exact: true }).click();
  await page.getByRole('button', { name: '停用插件', exact: true }).waitFor();
  expect(peer.authorization()).toBeUndefined();
  expect(peer.calls).toHaveLength(0);
  expect(errors).toEqual([]);
}, 120_000);

it('uses the SQLite host allowlist and sealed environment for a real stdio MCP child and disposes the catalog probe before revocation', async () => {
  const { readFile } = await import('node:fs/promises');
  const root = await mkdtemp(join(tmpdir(), 'keeco-mcp-stdio-local-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const pidFile = join(root, 'child.pid');
  const entry = join(root, 'approved.mjs');
  await writeFile(
    entry,
    `import {writeFileSync} from 'node:fs';import {serveStdio} from ${JSON.stringify(import.meta.resolve('@modelcontextprotocol/server/stdio'))};import {fixtureServer} from ${JSON.stringify(new URL('./fixtures/mcp-host/server.mjs', import.meta.url).href)};if(process.env.MCP_TEST_STDIO!=='sealed-only'||process.env.HOME)process.exit(9);writeFileSync(${JSON.stringify(pidFile)},String(process.pid));serveStdio(()=>fixtureServer());`
  );
  const key = randomBytes(32);
  const config = configSchema.parse({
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
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: `mcp_stdio_${randomBytes(6).toString('hex')}`
    },
    mcp: { executables: [{ id: 'isolated-stdio', entry: process.execPath, args: [entry] }] },
    logging: { level: 'silent' }
  });
  const host = await startPersonalLocal(config, {
    admissionRuns: true,
    hostKey: {
      id: 'stdio-test',
      state: async () => 'available' as const,
      current: async () => ({ keyId: 'stdio-test', key }),
      historical: async () => null,
      close: async () => {}
    }
  });
  cleanup.push(() => host.close());
  const boot = await host.accounts.localDefault({ ip: '127.0.0.1', userAgent: 'isolated-stdio' });
  const headers = {
    host: '127.0.0.1',
    origin: 'http://127.0.0.1',
    cookie: `${config.identity.cookieName}=${boot.login.token}`
  };
  const call = async (method: 'GET' | 'POST', url: string, payload?: unknown, status = 200) => {
    const result = await host.app.inject({
      method,
      url,
      headers,
      ...(payload === undefined ? {} : { payload: payload as never })
    });
    expect(result.statusCode, result.body).toBe(status);
    return result.json();
  };
  const files = [
    {
      path: 'plugin.json',
      contentBase64: Buffer.from(
        JSON.stringify({
          $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
          name: 'local-stdio',
          version: '1.0.0'
        })
      ).toString('base64')
    },
    {
      path: 'mcp.json',
      contentBase64: Buffer.from(
        JSON.stringify({
          $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
          mcpServers: {
            stdio: { type: 'stdio', executableId: 'isolated-stdio', isolationProfile: 'default' }
          }
        })
      ).toString('base64')
    }
  ];
  const imported = await call('POST', '/api/v1/standard-plugins/imports', {
    idempotencyKey: 'stdio-import',
    files
  });
  const installed = await call('POST', '/api/v1/standard-plugins/installations', {
    packageId: imported.revision.packageId,
    idempotencyKey: 'stdio-install'
  });
  const id = installed.id;
  await call(
    'POST',
    '/api/v1/mcp/approvals',
    {
      installationId: id,
      componentId: 'mcp:stdio',
      packageDigest: imported.revision.digest,
      expectedRevision: null,
      url: '',
      addresses: [],
      allowPrivateNetwork: false,
      tools: ['echo/a:b.c'],
      headers: {},
      environment: { MCP_TEST_STDIO: 'sealed-only' }
    },
    201
  );
  const enabled = await call('POST', `/api/v1/standard-plugins/installations/${id}/enable`, {
    expectedControlVersion: installed.controlVersion
  });
  expect(enabled.observedState).toBe('active');
  const child = Number(await readFile(pidFile, 'utf8'));
  expect(Number.isInteger(child) && child > 0 && child !== process.pid).toBe(true);
  expect(() => process.kill(child, 0)).toThrow();
  const catalog = await call('GET', '/api/v1/session-plugins');
  expect(
    catalog.items.find(
      (item: { selection?: { installationId?: string } }) => item.selection?.installationId === id
    )?.selection.operations
  ).toEqual(['mcp:stdio#echo/a:b.c']);
  await call('POST', '/api/v1/mcp/approvals/revoke', {
    installationId: id,
    componentId: 'mcp:stdio',
    packageDigest: imported.revision.digest,
    expectedRevision: 1
  });
  expect(() => process.kill(child, 0)).toThrow();
  const after = await call('GET', '/api/v1/session-plugins');
  expect(
    after.items.some(
      (item: { selection?: { installationId?: string } }) => item.selection?.installationId === id
    )
  ).toBe(false);
}, 30_000);

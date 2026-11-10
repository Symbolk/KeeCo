// Two real personal-local hosts, SQLite owners, HTTP, browser and model protocol.
// Every business record, attachment and credential lives under a disposable root.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { ProviderCredentialResolver } from '@keeco/model-gateway';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-tools-app-'));
const artifacts = resolve('.local/local-tools-acceptance');
await mkdir(artifacts, { recursive: true });
const report = {
  isolated: true,
  provider: 'loopback protocol fixture (no cloud/model service)',
  checks: [],
  pageErrors: [],
  cleaned: false
};
const check = (name) => {
  report.checks.push(name);
  console.log(`PASS ${name}`);
};
const hosts = [];
let browser;
const seen = [];
let scenario;
const provider = createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    assert.equal(req.headers.authorization, 'Bearer isolated-test-key');
    seen.push(body);
    const step = scenario?.steps[0];
    if (step?.before) await step.before(body);
    const delta = step
      ? {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: `fixture-call-${seen.length}`,
              type: 'function',
              function: {
                name: step.id.replaceAll('.', '_'),
                arguments: JSON.stringify(
                  typeof step.args === 'function' ? step.args(body) : (step.args ?? {})
                )
              }
            }
          ]
        }
      : { role: 'assistant', content: '本地工具任务已完成。' };
    if (step)
      assert.ok(
        body.tools?.some((t) => t.function?.name === step.id.replaceAll('.', '_')),
        `Tool not discovered: ${step.id}; available=${JSON.stringify(body.tools?.map((t) => t.function?.name))}`
      );
    if (step) scenario.steps.shift();
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const choice of [
      { index: 0, delta, finish_reason: null },
      { index: 0, delta: {}, finish_reason: step ? 'tool_calls' : 'stop' }
    ])
      res.write(
        `data: ${JSON.stringify({ id: 'protocol-fixture', object: 'chat.completion.chunk', model: 'local-wire', choices: [choice] })}\n\n`
      );
    res.end('data: [DONE]\n\n');
  } catch (error) {
    report.fixtureError = String(error);
    res.writeHead(500);
    res.end(String(error));
  }
});
await new Promise((done) => provider.listen(0, '127.0.0.1', done));
const providerOrigin = `http://127.0.0.1:${provider.address().port}`;
const freePort = async () => {
  const s = createServer();
  await new Promise((done) => s.listen(0, '127.0.0.1', done));
  const port = s.address().port;
  await new Promise((done) => s.close(done));
  return port;
};
const request = async (host, path, data, options = {}) => {
  const res = await fetch(`${host.origin}${path}`, {
    method: data === undefined ? 'GET' : 'POST',
    headers: {
      origin: host.origin,
      cookie: host.cookie ?? '',
      'content-type': 'application/json',
      ...options.headers
    },
    ...(data === undefined ? {} : { body: JSON.stringify(data) })
  });
  const body = await res.json();
  assert.equal(res.status, options.status ?? 200, `${path}: ${JSON.stringify(body)}`);
  return body;
};
const boot = async (host) => {
  host.runtime = await startPersonalLocal(host.config, {
    admissionRuns: true,
    hostKey: host.vault,
    staticRoot: resolve('dist/client')
  });
  const res = await fetch(`${host.origin}/api/v1/auth/local-default`, {
    method: 'POST',
    headers: {
      origin: host.origin,
      'content-type': 'application/json',
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.runtime.issueLocalBootstrapProof()
    },
    body: '{}'
  });
  assert.equal(res.status, 200, await res.clone().text());
  host.cookie = res.headers.get('set-cookie').split(';')[0];
  host.me = await request(host, '/api/v1/me');
};
const makeHost = async (name) => {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const key = randomBytes(32);
  const host = {
    name,
    origin,
    vault: {
      id: name,
      state: async () => 'available',
      current: async () => ({ keyId: name, key }),
      historical: async () => null,
      close: async () => {}
    },
    config: configSchema.parse({
      server: { port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `acceptance_${name}_${randomBytes(6).toString('hex')}`
      },
      personal: { dataRoot: join(root, name) },
      artifacts: { directory: join(root, `${name}-attachments`) },
      logging: { level: 'warn' }
    })
  };
  hosts.push(host);
  await boot(host);
  return host;
};
const seedModel = async (host) => {
  const catalog = host.runtime.runtime.context.personalLocalModelCatalog.catalog;
  const providerId = newEntityId(),
    modelId = newEntityId(),
    tenantId = host.me.tenantId;
  await catalog.createProvider({
    id: providerId,
    tenantId,
    providerKey: 'local-wire',
    name: '隔离联调模型',
    baseUrl: providerOrigin,
    credentialRef: new ProviderCredentialResolver(await host.runtime.secrets.box()).seal(
      'isolated-test-key'
    ),
    rpmLimit: null,
    tpmLimit: null,
    spendLimitMicros: null,
    status: 'active',
    ownerUserId: null
  });
  await catalog.createModel({
    id: modelId,
    tenantId,
    providerId,
    ownerUserId: null,
    modelId: 'local-wire',
    legacyModelIds: [],
    upstreamModelId: 'local-wire',
    upstreamModelName: null,
    baseModelName: null,
    name: { zh: '隔离联调模型' },
    modelVendor: null,
    modelTypes: ['chat'],
    modelFeatures: [],
    protocolCapabilities: null,
    webSearchEnabled: false,
    contextLength: null,
    maxOutputTokens: null,
    modelSource: null,
    pricing: null,
    status: 'enabled'
  });
  await catalog.createManualRoute({
    tenantId,
    modelCatalogId: modelId,
    providerId,
    upstreamModelId: 'local-wire',
    priority: 100,
    weight: 100,
    complianceTags: [],
    protocolCapabilities: null,
    protocol: 'openai.chat',
    status: 'enabled'
  });
};
const until = async (name, fn, timeout = 20000) => {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error(`Timed out: ${name}; ${JSON.stringify(last)}`);
};
const settled = async (host, runId) =>
  until(`run ${runId}`, async () => {
    const run = await host.runtime.runs.store.getRun(runId);
    if (run?.status === 'failed') throw new Error(`Run failed: ${JSON.stringify(run)}`);
    return run?.status === 'succeeded' ? run : null;
  });

const lastTool = (body) => {
  const result = body.messages.filter((m) => m.role === 'tool').at(-1);
  assert.ok(result, 'model must receive tool evidence');
  const text =
    typeof result.content === 'string'
      ? result.content
      : result.content.map((b) => b.text ?? '').join('');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
};
const setting = async (host, id, enabled) => {
  const catalog = await request(host, '/api/v1/account/capability-authorizations');
  const tool = catalog.capabilities.find((c) => c.id === id);
  assert.ok(tool, id);
  return request(host, '/api/v1/account/capability-settings', {
    capability: id,
    enabled,
    revision: tool.settingsRevision
  });
};
const execute = async (host, steps, text = '请用项目工具完成任务。', projectId) => {
  scenario = { steps: [...steps] };
  const draft = await request(host, '/api/v1/session-drafts', {}, { status: 201 });
  const accepted = await request(
    host,
    '/api/v1/session-inputs',
    {
      submissionToken: draft.submissionToken,
      kind: 'advance',
      text,
      ...(projectId ? { projectId } : {})
    },
    { status: 202 }
  );
  const sessionId = accepted.sessionId;
  const runId = await until(
    'tool run binding',
    async () => (await request(host, `/api/v1/sessions/${sessionId}`)).session.mainRunId
  );
  const run = await settled(host, runId);
  assert.equal(scenario.steps.length, 0);
  return { sessionId, runId, run };
};
try {
  const host = await makeHost('tools');
  await seedModel(host);
  const initial = await request(host, '/api/v1/account/capability-authorizations');
  assert.ok(initial.capabilities.some((c) => c.id === 'project.create' && c.registered));
  assert.ok(initial.capabilities.every((c) => !c.enabled));
  check('local_plugin_catalog_and_default_deny');
  await request(host, '/api/v1/account/capability-settings/batch', {
    enabled: true,
    items: initial.capabilities.map((c) => ({
      capability: c.id,
      revision: c.settingsRevision,
      definitionDigest: c.definitionDigest
    }))
  });
  check('account_batch_authorization_uses_shared_center');
  let project, createdSession;
  const operations = [
    'project.create',
    'project.read',
    'project.update',
    'project.archive',
    'project.restore',
    'project.search',
    'session.current',
    'session.create'
  ];
  const task = await execute(host, [
    { id: 'agent.capabilities', args: { names: operations } },
    { id: 'project.search', args: { query: '工具联调' } },
    { id: 'project.create', args: { name: '工具联调项目', description: '由本地智能体工具创建' } },
    {
      id: 'project.read',
      args: (body) => {
        project = lastTool(body).project;
        assert.ok(project?.id, JSON.stringify(lastTool(body)));
        return { projectId: project.id };
      }
    },
    {
      id: 'project.update',
      args: (body) => {
        project = lastTool(body).project;
        return {
          projectId: project.id,
          expectedRevision: project.revision,
          description: '已经由工具修改并核验'
        };
      }
    },
    {
      id: 'project.archive',
      args: (body) => {
        project = lastTool(body).project;
        return { projectId: project.id, expectedRevision: project.revision };
      }
    },
    {
      id: 'project.restore',
      args: (body) => {
        project = lastTool(body).project;
        assert.equal(project.lifecycle, 'archived');
        return { projectId: project.id, expectedRevision: project.revision };
      }
    },
    {
      id: 'session.create',
      args: (body) => {
        project = lastTool(body).project;
        assert.equal(project.lifecycle, 'active');
        return { title: '工具创建的项目会话', projectId: project.id };
      }
    },
    {
      id: 'session.current',
      args: (body) => {
        createdSession = lastTool(body).session;
        assert.equal(createdSession.projectId, project.id);
        return {};
      }
    }
  ]);
  const persisted = (await request(host, `/api/v1/projects/${project.id}`)).project;
  assert.equal(persisted.description, '已经由工具修改并核验');
  assert.equal(
    (await request(host, `/api/v1/projects/${project.id}/sessions`)).sessions[0].id,
    createdSession.id
  );
  assert.equal(
    (
      await host.runtime.runtime.context.sqliteDatabase.query(
        'SELECT count(*) AS n FROM agent_run_tool_approvals'
      )
    ).rows[0].n,
    0
  );
  check(
    'agent_discovers_executes_project_crud_and_creates_project_session_without_duplicate_approval'
  );
  const location = await execute(
    host,
    [
      { id: 'agent.capabilities', args: { names: ['session.current'] } },
      { id: 'session.current', args: {} }
    ],
    '请确认当前项目。',
    project.id
  );
  const locationResult = lastTool(seen.at(-1));
  assert.equal(locationResult.project?.id, project.id, JSON.stringify(locationResult));
  assert.equal(locationResult.session.id, location.sessionId);
  check('project_session_admission_and_trusted_current_location');
  const before = (await request(host, '/api/v1/projects')).projects.length;
  await execute(
    host,
    [
      { id: 'agent.capabilities', args: { names: ['project.create'] } },
      {
        id: 'project.create',
        args: { name: '不得创建', description: '' },
        before: () => setting(host, 'project.create', false)
      }
    ],
    '检查授权已撤销的工具。'
  );
  assert.equal((await request(host, '/api/v1/projects')).projects.length, before);
  assert.match(JSON.stringify(lastTool(seen.at(-1))), /denied|允许|授权|permission/i);
  check('revocation_after_binding_blocks_actual_tool_effect');
  await request(
    host,
    `/api/v1/projects/${project.id}/update`,
    { name: '冲突修改', description: '', lifecycle: 'active', expectedRevision: 1 },
    { status: 409 }
  );
  const foreign = await makeHost('other');
  await request(foreign, `/api/v1/projects/${project.id}`, undefined, { status: 403 });
  check('project_revision_and_cross_account_boundary');
  const accountId = host.me.accountId;
  await host.runtime.close();
  host.runtime = null;
  await boot(host);
  assert.equal(host.me.accountId, accountId);
  assert.equal(
    (await request(host, `/api/v1/projects/${project.id}`)).project.description,
    persisted.description
  );
  const reopened = await request(host, '/api/v1/account/capability-authorizations');
  assert.equal(reopened.capabilities.find((c) => c.id === 'project.create').enabled, false);
  assert.equal(reopened.capabilities.find((c) => c.id === 'project.read').enabled, true);
  check('restart_preserves_projects_and_authorizations');
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.on('pageerror', (e) => report.pageErrors.push(e.message));
  await page.goto(`${host.origin}/session/${task.sessionId}`, { waitUntil: 'domcontentloaded' });
  await page
    .getByText('本地工具任务已完成。', { exact: false })
    .first()
    .waitFor({ timeout: 15000 });
  await page.screenshot({ path: join(artifacts, 'local-tool-result.png'), fullPage: true });
  assert.deepEqual(report.pageErrors, []);
  check('browser_displays_completed_tool_task');
  await page.goto(`${host.origin}/settings?section=authorizations`, {
    waitUntil: 'domcontentloaded'
  });
  const allow = page.getByRole('switch', { name: '允许使用创建项目', exact: true });
  await allow.waitFor({ timeout: 15000 });
  await allow.click();
  await until(
    'browser grant persisted',
    async () =>
      (await request(host, '/api/v1/account/capability-authorizations')).capabilities.find(
        (c) => c.id === 'project.create'
      ).enabled
  );
  await until('switch state', async () => (await allow.getAttribute('aria-checked')) === 'true');
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(artifacts, 'local-authorizations.png'), fullPage: true });
  await page.goto(`${host.origin}/session/${task.sessionId}`, { waitUntil: 'domcontentloaded' });
  scenario = {
    steps: [
      { id: 'agent.capabilities', args: { names: ['project.create'] } },
      {
        id: 'project.create',
        args: { name: '浏览器触发项目', description: '通过页面授权并发送任务创建' }
      }
    ]
  };
  const sent = page
    .waitForResponse(
      (r) => r.url().endsWith('/api/v1/session-inputs') && r.request().method() === 'POST'
    )
    .catch(() => null);
  await page.getByRole('textbox').first().fill('请创建一个名为浏览器触发项目的项目。');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  const response = await sent;
  assert.ok(response, 'browser submit response');
  assert.equal(response.status(), 202, await response.text());
  const browserRunId = await until('browser tool continuation', async () => {
    const id = (await request(host, `/api/v1/sessions/${task.sessionId}`)).session.mainRunId;
    return id && id !== task.runId ? id : null;
  });
  await settled(host, browserRunId);
  assert.ok(
    (await request(host, '/api/v1/projects')).projects.some((p) => p.name === '浏览器触发项目')
  );
  assert.deepEqual(report.pageErrors, []);
  await until(
    'browser settled composer',
    async () => !(await page.getByRole('button', { name: '停止', exact: true }).count())
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('本地工具任务已完成。', { exact: false }).first().waitFor();
  assert.equal(await page.getByText('当前任务权限读取失败，切换时将重新核验。').count(), 0);
  assert.equal(
    (await request(host, `/api/v1/runs/${browserRunId}/approval-mode`)).mode,
    'on_demand'
  );
  assert.deepEqual((await request(host, `/api/v1/runs/${browserRunId}/approvals`)).approvals, []);
  await page.screenshot({ path: join(artifacts, 'browser-created-project.png'), fullPage: true });
  check('browser_grants_capability_and_agent_executes_tool_from_user_input');
} catch (error) {
  report.failure = String(error);
  process.exitCode = 1;
  console.error(error);
  if (browser)
    for (const context of browser.contexts())
      for (const page of context.pages())
        await page.screenshot({ path: join(artifacts, 'failure.png'), fullPage: true });
  for (const host of hosts)
    if (host.runtime)
      console.error(
        host.name,
        JSON.stringify(
          (
            await host.runtime.runtime.context.sqliteDatabase.query(
              'SELECT id,status,blocked_reason FROM session_inputs ORDER BY created_at DESC LIMIT 3'
            )
          ).rows
        )
      );
  await writeFile(join(artifacts, 'fixture-requests.json'), JSON.stringify(seen, null, 2));
} finally {
  await browser?.close();
  for (const host of hosts) await host.runtime?.close().catch((e) => console.error(e));
  await new Promise((done) => provider.close(done));
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  report.modelRequests = seen.length;
  await writeFile(join(artifacts, 'report.json'), JSON.stringify(report, null, 2));
}

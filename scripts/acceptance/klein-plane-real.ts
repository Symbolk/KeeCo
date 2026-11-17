import type { SessionPluginSelection } from '@keeco/contracts';
/** Full isolated Session → shipped Klein → generated plugin → existing Plane tab acceptance.
 * Credentials stay in memory. The source host and Plane instance are explicit test inputs. */
import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { z } from 'zod';
type Resource = { resourceId: string };
import { randomBytes } from 'node:crypto';
import { cp, mkdtemp, mkdir, readFile, realpath, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/src/local-entry.js';
import { openConnectedCodingModel } from './connected-coding-model.js';

const workflowUi = process.env.KLEIN_PLANE_WORKFLOW_UI === '1';
const evidence = resolve(process.argv[2] ?? '.local/klein-plane/session-acceptance');
const root = await mkdtemp(join(tmpdir(), 'keeco-klein-real-'));
const required = (key: string) => {
  const value = process.env[key];
  if (!value) throw Error(`Set ${key}`);
  return resolve(value);
};
const state = JSON.parse(await readFile(required('KLEIN_PLANE_STATE'), 'utf8'));
const source = required('KLEIN_PLANE_SOURCE');
const projectName: string = state.projectName ?? 'Klein Source Acceptance';
const origin = `http://127.0.0.1:${state.ports.proxy}`;
await mkdir(evidence, { recursive: true });
const report: Record<string, unknown> = { passed: false, isolated: true, root };
let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
let provider: Awaited<ReturnType<typeof openConnectedCodingModel>> | undefined;
async function runAcceptance() {
  const repository = join(await realpath(root), 'plane');
  await cp(source, repository, {
    recursive: true,
    filter: (path) => !path.endsWith('/.git') && !path.endsWith('/node_modules')
  });
  provider = await openConnectedCodingModel(
    required('ACCEPTANCE_CONNECTED_DATA_ROOT'),
    process.env.ACCEPTANCE_MODEL_ID,
    {
      maxOutputTokens: 4096,
      ...(workflowUi ? { requireContextLength: false } : {}),
      ...(process.env.ACCEPTANCE_CONTROL_ROOT
        ? { controlRoot: required('ACCEPTANCE_CONTROL_ROOT') }
        : {})
    }
  );
  report.model = provider.model.name;
  report.calls = provider.calls;
  const key = randomBytes(32);
  let localOrigin = 'http://127.0.0.1';
  let port;
  if (workflowUi) {
    const server = (await import('node:net')).createServer();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    assert(address && typeof address === 'object');
    port = address.port;
    localOrigin += ':' + port;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  host = await startPersonalLocal(
    configSchema.parse({
      ...(port ? { server: { host: '127.0.0.1', port } } : {}),
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      browserUse: {
        launchRoot: join(root, 'browser'),
        headless: true,
        devServices: [
          { host: '127.0.0.1', port: state.ports.proxy, label: 'isolated Plane source' }
        ]
      },
      identity: {
        mode: 'local-default',
        localOrigin,
        cookieName: 'isolated_klein'
      },
      logging: { level: 'info' }
    }),
    {
      admissionRuns: true,
      ...(workflowUi ? { uiDirectory: resolve('dist/client') } : {}),
      userTerminalHome: join(root, 'home'),
      kleinToolchain: {
        compilerRoot: required('KLEIN_COMPILER_ROOT'),
        ...(workflowUi ? {} : { python: required('KLEIN_PYTHON') }),
        ...(process.env.KLEIN_RUNTIME_ROOT ? { runtimeRoot: process.env.KLEIN_RUNTIME_ROOT } : {})
      },
      hostKey: {
        id: 'isolated-klein',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated-klein', key }),
        historical: async () => null,
        close: async () => {},
        chooseProjectDirectory: async () => repository
      }
    }
  );
  console.log('KLEIN_ACCEPTANCE host ready');
  assert(
    host.runtime.context.get('dataPluginHost')?.active,
    `Data history host must be live: ${JSON.stringify(host.runtime.composition.snapshot().filter((row) => row.id === 'keeco-data-chat'))}`
  );
  const boot = await host.owners.bootstrap({
    ip: '127.0.0.1',
    userAgent: 'isolated-klein-acceptance'
  });
  const headers = {
    host: new URL(localOrigin).host,
    origin: localOrigin,
    cookie: `isolated_klein=${boot.token}`
  };
  const api = async <T = unknown>(url: string, payload?: object, expected = 200): Promise<T> => {
    const response = await host!.app.inject({
      url,
      headers,
      ...(payload ? { method: 'POST', payload } : { method: 'GET' })
    });
    assert.equal(response.statusCode, expected, `${url}: ${response.body}`);
    return response.json();
  };
  const supplied = await api<{ data: { id: string } }>(
    '/api/v1/model-providers?scope=own',
    {
      providerKey: 'isolated-klein',
      name: 'Klein real acceptance',
      baseUrl: provider.baseUrl,
      apiKey: provider.apiKey
    },
    201
  );
  const model = await api<{ data: { id: string } }>(
    '/api/v1/models?scope=own',
    {
      providerId: supplied.data.id,
      modelId: 'isolated-klein',
      upstreamModelId: 'isolated-klein',
      name: provider.model.name,
      protocol: 'openai.chat'
    },
    201
  );
  await api(`/api/v1/models/update?scope=own&id=${model.data.id}`, {
    contextLength: provider.model.contextLength ?? 65536,
    maxOutputTokens: 4096,
    protocolCapabilities: {
      'openai.chat': {
        parameterProfile: {
          revision: 'klein-real-v1',
          controls: [],
          assistantReasoning:
            provider.model.reasoningReplayProtocol === 'assistant-reasoning-v1' ? 'replay' : 'omit'
        }
      }
    }
  });
  await api('/api/self/v1/models/default', { defaultModelId: model.data.id });
  const current = (await host.owners.current())!;
  const actor = {
    subjectKind: 'user' as const,
    subjectId: current.userId,
    tenantId: current.tenantId
  };
  const chosen = await api<{ selection: { token: string } }>(
    '/api/v1/projects/local-folder/choose',
    {}
  );
  const { project } = await api<{ project: { id: string } }>(
    '/api/v1/projects/local-folder/create',
    {
      name: 'Klein Plane source',
      selectionToken: chosen.selection.token,
      commandKey: 'klein-plane-acceptance'
    }
  );
  if (workflowUi) {
    const { runPlaneWorkflowUi } = await import('./klein-plane-workflow-ui.js');
    report.workflow = await runPlaneWorkflowUi({
      host,
      api,
      origin: localOrigin,
      site: origin,
      projectId: project.id,
      cookie: boot.token,
      state,
      evidence
    });
    assert(provider.calls.some((call) => (call.billingReceipts ?? 0) > 0));
    return;
  }
  const selection = async (key: string) => {
    const { items } = await api<{
      items: { packageKey: string; selection?: SessionPluginSelection }[];
    }>('/api/v1/session-plugins');
    const selected = items.find((item) => item.packageKey === key)?.selection;
    assert(selected, `Plugin ${key} must be available in this session`);
    return selected;
  };
  const klein = await selection('klein');

  report.klein = klein;
  let sessionId: string | undefined;
  let lastRunId: string | null = null;
  let browserResourceId: string | undefined = undefined;
  const run = async (text: string, plugins: SessionPluginSelection[]) => {
    const allowed = new Set(
      plugins.flatMap((plugin) =>
        'cordis' in plugin ? plugin.operations : [`plugin.native-${plugin.installationId}`]
      )
    );
    const approved = new Set<string>();
    const draft = await api<{ submissionToken: string }>('/api/v1/session-drafts', {}, 201);
    const accepted = await api<{ sessionId: string }>(
      '/api/v1/session-inputs',
      {
        submissionToken: draft.submissionToken,
        ...(sessionId ? { sessionId } : { projectId: project.id }),
        kind: 'advance',
        modelId: model.data.id,
        text,
        plugins,
        executionOptions: { taskMode: 'execute', approvalMode: 'on_demand' }
      },
      202
    );
    sessionId = accepted.sessionId;
    report.sessionId = sessionId;
    const until = Date.now() + 600000;
    let status = 'pending';
    let runId: string | null = null;
    let renewedAt = 0;
    while (Date.now() < until) {
      // Represent the test owner's open browser controller through the normal
      // authenticated UI port. Renew the same lease; never move its fence or
      // let a plugin grant itself browser authority. Tokens stay in memory.
      if (browserResourceId && Date.now() - renewedAt > 30000) {
        await api(`/api/v1/interactions/${browserResourceId}/controller-token`, {});
        renewedAt = Date.now();
      }
      const detail = await api<{ session: { mainRunId: string | null } }>(
        `/api/v1/sessions/${sessionId}`
      );
      runId = detail.session.mainRunId;
      const record = runId ? await host!.runs!.store.getRun(runId) : null;
      status = record?.status ?? 'pending';
      if (runId && runId !== lastRunId) {
        const pending = await api<{
          approvals: {
            actionable: boolean;
            callId: string;
            capabilityId: string;
            requestDigest: string;
          }[];
        }>(`/api/v1/runs/${runId}/approvals`);
        for (const row of pending.approvals.filter(
          (row) => row.actionable && !approved.has(row.callId)
        )) {
          assert(
            allowed.has(row.capabilityId),
            `Approval outside explicitly selected test plugin: ${row.capabilityId}`
          );
          await api(`/api/v1/genui/runs/${runId}/permissions/${encodeURIComponent(row.callId)}`, {
            decision: 'approved',
            requestDigest: row.requestDigest
          });
          approved.add(row.callId);
          console.log('KLEIN_ACCEPTANCE approved exact plugin call', row.capabilityId);
        }
        if (['succeeded', 'failed', 'cancelled', 'exhausted'].includes(status)) break;
      }
      await delay(1000);
    }
    const items = await api(`/api/v1/sessions/${sessionId}/items?limit=100`);
    await writeFile(
      join(evidence, `session-${Date.now()}.json`),
      JSON.stringify({ status, runId, items }, null, 2),
      { mode: 0o600 }
    );
    console.log('KLEIN_ACCEPTANCE turn', status, runId);
    assert.equal(status, 'succeeded');
    assert.notEqual(runId, lastRunId);
    lastRunId = runId;
    return JSON.stringify(items);
  };
  console.log('KLEIN_ACCEPTANCE compiling through real model');
  await run('@Klein 把这个项目编译成插件，我想在新会话里查工作区和项目。', [
    { ...klein, operations: ['klein.inspect', 'klein.compile'] }
  ]);
  assert(lastRunId);
  const compilation = (
    await host.runs!.store.listNativeToolResults!(lastRunId, ['klein.compile'])
  )[0]?.value;
  assert(
    compilation &&
      typeof compilation === 'object' &&
      'compiledPluginId' in compilation &&
      typeof compilation.compiledPluginId === 'string' &&
      'packageKey' in compilation &&
      typeof compilation.packageKey === 'string' &&
      'artifactDigest' in compilation
  );
  assert('pluginDirectory' in compilation && typeof compilation.pluginDirectory === 'string');
  const discovery = (await host.runs!.store.listNativeToolResults!(lastRunId, ['klein.inspect']))[0]
    ?.value;
  report.discovery = discovery;
  const { compiledPluginId, packageKey, artifactDigest } = compilation;
  report.compiledPluginId = compiledPluginId;
  report.compilation = compilation;
  console.log('KLEIN_ACCEPTANCE installing through real model');
  await run('把刚生成的插件装到我的插件库。', [{ ...klein, operations: ['klein.install'] }]);
  assert(lastRunId);
  report.installation = (
    await host.runs!.store.listNativeToolResults!(lastRunId, ['klein.install'])
  )[0]?.value;
  const plane = await selection(packageKey);
  report.plane = plane;
  assert('installationId' in plane && plane.operations.length > 0);
  report.authorSessionId = sessionId;
  const consumer = await api<{ sessionId: string }>(
    '/api/v1/sessions',
    { title: '查询 Plane 项目', commandKey: 'use-generated-plane' },
    201
  );
  assert.notEqual(consumer.sessionId, sessionId);
  sessionId = consumer.sessionId;
  lastRunId = null;
  const resource = await api<Resource>(
    '/api/v1/interactions/resources',
    { kind: 'browser', url: origin + '/', sessionId },
    201
  );
  browserResourceId = resource.resourceId;
  const browser = host.runtime.context.browserUse.plugin;
  const admission = await browser.service.applicationResourceAdmission({
    subjectId: current.ownerId,
    resourceId: resource.resourceId,
    readOnly: true
  });
  await browser.provider.borrowApplicationPage(
    admission.binding,
    admission.assertCurrent,
    async (leasedPage) => {
      const page = leasedPage as Page;
      const context = page.context();
      const csrf = await (await context.request.get(origin + '/auth/get-csrf-token/')).json();
      const login = await context.request.post(origin + '/auth/sign-in/', {
        form: {
          email: state.email,
          password: state.password,
          csrfmiddlewaretoken: csrf.csrf_token
        },
        headers: { Origin: origin, Referer: origin + '/' },
        maxRedirects: 0
      });
      assert.equal(login.status(), 302);
      await page.goto(origin + '/' + state.workspaceSlug + '/projects/', {
        waitUntil: 'domcontentloaded'
      });
      await page.getByText(projectName, { exact: true }).first().waitFor({ timeout: 90000 });
      assert.equal(context.pages().length, 1);
      await page.screenshot({ path: join(evidence, 'plane-before.png') });
    }
  );
  const before = await api<{ resources: Resource[] }>(
    `/api/v1/interactions/resources?sessionId=${sessionId}`
  );
  assert.equal(before.resources.length, 1);
  report.resourceId = resource.resourceId;
  console.log('KLEIN_ACCEPTANCE reading Plane through generated plugin');
  const final = await run('@Plane 我们有哪些项目？', [plane]);
  assert(final.includes(projectName));
  assert('installationId' in plane && lastRunId);
  const readCalls = (await host.runs!.store.listNativeToolResults!(lastRunId)).filter(
    (call) => call.tool === `plugin.native-${plane.installationId}`
  );
  const projectResult = z.object({
    id: z.literal(state.projectId),
    name: z.literal(projectName),
    identifier: z.string()
  });
  const returned = readCalls
    .flatMap(({ value }) => {
      const list = z.object({ data: z.array(z.unknown()) }).safeParse(value);
      return list.success ? list.data.data : [];
    })
    .map((item) => projectResult.safeParse(item))
    .find((item) => item.success);
  assert(returned?.success, 'The generated plugin must return the actual project from Plane');
  report.project = returned.data;
  const { revision } = await host.pluginPlatform!.service.inspect(actor, plane.installationId);
  assert.equal(revision.digest, artifactDigest);
  assert(revision.components.some((component) => component.kind === 'bundle-host'));
  const artifact = join(evidence, 'Plane-Bundle-' + revision.digest.slice(7, 19));
  for (const file of revision.assets) {
    const bytes: Buffer = await readFile(join(compilation.pluginDirectory, file.path));
    assert.equal('sha256:' + createHash('sha256').update(bytes).digest('hex'), file.digest);
    const path = join(artifact, file.path);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }
  report.artifact = {
    directory: artifact,
    artifactDigest: revision.digest,
    version: revision.originalVersion
  };
  report.successfulPlaneToolCalls = readCalls.length;
  report.reads = readCalls.map((call) => ({
    operation: call.arguments.operation,
    recordedAt: call.recordedAt
  }));

  const after = await api<{ resources: Resource[] }>(
    `/api/v1/interactions/resources?sessionId=${sessionId}`
  );
  assert.deepEqual(
    after.resources.map((r) => r.resourceId),
    before.resources.map((r) => r.resourceId)
  );
  await browser.provider.borrowApplicationPage(
    admission.binding,
    admission.assertCurrent,
    async (leasedPage) => {
      const page = leasedPage as Page;
      assert.equal(page.context().pages().length, 1);
      await page.screenshot({ path: join(evidence, 'plane-after.png') });
    }
  );
  assert(provider.calls.some((call) => (call.billingReceipts ?? 0) > 0));
  report.reusedExistingTab = true;
}
try {
  await runAcceptance();
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.stack : String(error);
  process.exitCode = 1;
  console.error('KLEIN_ACCEPTANCE FAILED', report.error);
} finally {
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
  await host?.close();
  await provider?.close();
  if (report.passed) {
    await rm(root, { recursive: true, force: true });
    report.cleaned = true;
    await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2), {
      mode: 0o600
    });
  }
}

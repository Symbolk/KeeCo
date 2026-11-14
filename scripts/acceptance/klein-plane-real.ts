import type { SessionPluginSelection } from '@keeco/contracts';
/** Full isolated Session → shipped Klein → generated plugin → existing Plane tab acceptance.
 * Credentials stay in memory. The source host and Plane instance are explicit test inputs. */
import assert from 'node:assert/strict';
import type { Page } from 'playwright';
type Resource = { resourceId: string };
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/src/local-entry.js';
import { openConnectedCodingModel } from './connected-coding-model.js';

const evidence = resolve(process.argv[2] ?? '.local/klein-plane/session-acceptance');
const root = await mkdtemp(join(tmpdir(), 'keeco-klein-real-'));
const required = (key: string) => {
  const value = process.env[key];
  if (!value) throw Error(`Set ${key}`);
  return resolve(value);
};
const state = JSON.parse(await readFile(required('KLEIN_PLANE_STATE'), 'utf8'));
const source = required('KLEIN_PLANE_SOURCE');
const origin = `http://127.0.0.1:${state.ports.proxy}`;
await mkdir(evidence, { recursive: true });
const report: Record<string, unknown> = { passed: false, isolated: true, root };
let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
let provider: Awaited<ReturnType<typeof openConnectedCodingModel>> | undefined;
try {
  const repository = join(root, 'plane');
  execFileSync('git', ['clone', '--local', '--no-hardlinks', source, repository], {
    stdio: 'ignore'
  });
  provider = await openConnectedCodingModel(
    required('ACCEPTANCE_CONNECTED_DATA_ROOT'),
    process.env.ACCEPTANCE_MODEL_ID,
    {
      maxOutputTokens: 4096,
      ...(process.env.ACCEPTANCE_CONTROL_ROOT
        ? { controlRoot: required('ACCEPTANCE_CONTROL_ROOT') }
        : {})
    }
  );
  report.model = provider.model.name;
  report.calls = provider.calls;
  const key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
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
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_klein'
      },
      logging: { level: 'info' }
    }),
    {
      admissionRuns: true,
      userTerminalHome: join(root, 'home'),
      kleinToolchain: {
        compilerRoot: required('KLEIN_COMPILER_ROOT'),
        python: required('KLEIN_PYTHON')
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
    host: '127.0.0.1',
    origin: 'http://127.0.0.1',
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
    contextLength: provider.model.contextLength,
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
  const compiled = await run(
    '请使用已选择的 Klein 插件，先调用 klein.inspect（参数 {}）检查当前项目，再调用 klein.compile（参数 {"version":"0.1.0"}）编译当前项目为 Plane 插件，版本 0.1.0。现在只编译，不安装。这两个步骤无需制定计划或重复检查。必须真实调用工具，最后完整输出工具返回的 compiledPluginId。不要使用终端或自己模拟结果。',
    [{ ...klein, operations: ['klein.inspect', 'klein.compile'] }]
  );
  const match = compiled.match(
    /compiledPluginId[^0-9a-f]+([0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/
  );
  assert(match, 'actual compiledPluginId required');
  report.compiledPluginId = match[1];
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
      await page
        .getByText('Klein Source Acceptance', { exact: true })
        .first()
        .waitFor({ timeout: 90000 });
      assert.equal(context.pages().length, 1);
      await page.screenshot({ path: join(evidence, 'plane-before.png') });
    }
  );
  const before = await api<{ resources: Resource[] }>(
    `/api/v1/interactions/resources?sessionId=${sessionId}`
  );
  assert.equal(before.resources.length, 1);
  report.resourceId = resource.resourceId;
  console.log('KLEIN_ACCEPTANCE installing through real model');
  await run(
    `请使用 Klein install 工具安装刚编译的 Plane 插件。compiledPluginId=${match[1]}，resourceId=${resource.resourceId}。网站已登录，必须复用这个标签，不新开浏览器。必须真实调用安装工具并返回安装状态和 installationId。`,
    [{ ...klein, operations: ['klein.install'] }]
  );
  const plane = await selection('plane');
  report.plane = plane;
  assert('installationId' in plane && plane.operations.length === 3);
  const capability = `plugin.native-${plane.installationId}`;
  const permissions = await api<{
    capabilities: {
      id: string;
      registered: boolean;
      defaultAllowed: boolean;
      settingsRevision: number;
      definitionDigest: string;
    }[];
  }>('/api/v1/account/capability-authorizations');
  const permission = permissions.capabilities.find((item) => item.id === capability);
  assert(permission?.registered);
  if (!permission.defaultAllowed)
    await api('/api/v1/account/capability-settings/batch', {
      enabled: true,
      items: [
        {
          capability,
          revision: permission.settingsRevision,
          definitionDigest: permission.definitionDigest
        }
      ]
    });
  console.log('KLEIN_ACCEPTANCE reading Plane through generated plugin');
  const final = await run(
    `请使用已选择的 Plane 插件读取网站数据。使用现有 resourceId=${resource.resourceId}，先读工作区，再读 ${state.workspaceSlug} 工作区中的项目列表，再读该列表中的 Klein Source Acceptance 项目详情。这三个连续读取无需制定计划。仅使用 Plane 插件的三个只读工具，不使用其他浏览器或终端工具。最后给出真实项目名称、ID 和 identifier。`,
    [plane]
  );
  assert(final.includes(state.projectId), 'actual Plane project ID must be returned');
  assert(final.includes('Klein Source Acceptance'));
  assert('installationId' in plane && lastRunId);
  const readCalls = (await host.runs!.store.listNativeToolResults!(lastRunId)).filter(
    (call) =>
      call.tool === `plugin.native-${plane.installationId}` &&
      call.arguments.arguments &&
      (call.arguments.arguments as { resourceId?: string }).resourceId === resource.resourceId
  );
  assert.deepEqual(
    [...new Set(readCalls.map((call) => call.arguments.operation))].sort(),
    [...plane.operations].sort()
  );
  const { revision } = await host.pluginPlatform!.service.inspect(actor, plane.installationId);
  assert(revision.components.some((component) => component.kind === 'bundle-host'));
  const artifact = join(evidence, 'Plane-Bundle-' + revision.digest.slice(7, 19));
  for (const file of revision.assets) {
    const result: { statusCode: number; rawPayload: Buffer } = await host.app.inject({
      url: `/api/v1/artifacts/${file.artifactId}/content`,
      headers
    });
    assert.equal(result.statusCode, 200);
    assert.equal(
      'sha256:' + createHash('sha256').update(result.rawPayload).digest('hex'),
      file.digest
    );
    const path = join(artifact, file.path);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, result.rawPayload);
  }
  report.artifact = {
    directory: artifact,
    artifactDigest: revision.digest,
    version: revision.originalVersion
  };
  report.successfulPlaneToolCalls = readCalls.length;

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

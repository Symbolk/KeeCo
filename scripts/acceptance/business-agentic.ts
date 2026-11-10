// Real authorized model -> native KeeCo session -> Browser Use -> packaged Skill -> Creator.
// The target is the production KeeCo application running on an isolated database, not an HTML fixture.
import { acceptancePath } from './acceptance-location.mjs';
import { configSchema } from '@keeco/config';
import type { BusinessWorkflowView } from '@keeco/contracts';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer as socketServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { startPersonalLocal } from '../../apps/api/src/local-entry.js';
import { openConnectedCodingModel } from './connected-coding-model.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-business-agentic-'));
const output = resolve(process.env.KEECO_BUSINESS_AGENTIC_OUTPUT ?? '.local/business-agentic');
await mkdir(output, { recursive: true });
const report: Record<string, unknown> = {
  passed: false,
  cleaned: false,
  realModel: true,
  fabricatedBusinessPage: false,
  target: 'production KeeCo application on isolated SQLite'
};
let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
let provider: Awaited<ReturnType<typeof openConnectedCodingModel>> | undefined;
let vite: Awaited<ReturnType<typeof createServer>> | undefined;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
let stopRequested = false;
process.once('SIGINT', () => {
  stopRequested = true;
});
process.once('SIGTERM', () => {
  stopRequested = true;
});
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
try {
  provider = await openConnectedCodingModel(
    acceptancePath(),
    process.env.KEECO_BUSINESS_AGENTIC_MODEL ?? 'sophnet/qwen3.7-max',
    {
      maxOutputTokens: 8192
    }
  );
  report.model = provider.model;
  report.calls = provider.calls;
  vite = await createServer({
    root: resolve('src/client'),
    configFile: resolve('src/client/vite.config.ts'),
    cacheDir: join(root, 'vite'),
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }
  });
  await vite.listen();
  const socket = socketServer();
  await new Promise<void>((done) => socket.listen(0, '127.0.0.1', done));
  const port = (socket.address() as { port: number }).port;
  await new Promise<void>((done) => socket.close(() => done()));
  const origin = `http://127.0.0.1:${port}`;
  const cookieName = 'isolated_business_agentic';
  const key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: { mode: 'local-default', localOrigin: origin, cookieName },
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
      logging: { level: 'silent' },
      dev: { ui: { upstream: vite.resolvedUrls!.local[0]!.replace(/\/$/, '') } },
      browserUse: {
        launchRoot: join(root, 'browser'),
        devServices: [{ host: '127.0.0.1', port, label: 'isolated-production-keeco' }]
      }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'isolated-business',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated-business', key }),
        historical: async () => null,
        close: async () => {},
        chooseProjectDirectory: async () => resolve('src/client/app/pages')
      }
    }
  );
  const boot = await host.owners.bootstrap({
    ip: '127.0.0.1',
    userAgent: 'business-agentic-acceptance'
  });
  const headers = {
    host: `127.0.0.1:${port}`,
    origin,
    cookie: `${cookieName}=${boot.token}`
  };
  async function api(method: 'GET' | 'POST', url: string, payload?: object) {
    const response = await host!.app.inject({
      method,
      url,
      headers,
      ...(payload ? { payload } : {})
    });
    assert(
      [200, 201, 202].includes(response.statusCode),
      `${url}: ${response.statusCode} ${response.body}`
    );
    return response.json();
  }
  const relay = await api('POST', '/api/v1/model-providers?scope=own', {
    providerKey: 'authorized-business',
    name: 'Authorized real model',
    baseUrl: provider.baseUrl,
    apiKey: provider.apiKey
  });
  const model = await api('POST', '/api/v1/models?scope=own', {
    providerId: relay.data.id,
    modelId: 'business-real',
    name: provider.model.name,
    upstreamModelId: provider.model.modelId,
    protocol: 'openai.chat',
    contextLength: provider.model.contextLength ?? 32768,
    maxOutputTokens: 8192
  });
  await api('POST', '/api/self/v1/models/default', { defaultModelId: model.data.id });
  const allowed = new Set([
    'agent.capabilities',
    'business_web_workflow',
    'business_web_execute',
    'browser.open',
    'browser.observe',
    'browser.act',
    'browser.wait',
    'browser.tabs',
    'browser.read',
    'browser.files',
    'browser.diagnostics',
    'business_system_catalog',
    'business_system_create',
    'business_system_read',
    'business_system_record_requirements',
    'business_system_revise',
    'skill_creator_catalog',
    'skill_creator_read',
    'skill_creator_create',
    'skill_creator_test',
    'business_system_test',
    'skill_creator_record_requirements',
    'skill_creator_revise',
    'project.files.read',
    'project.files.list',
    'project.files.search',
    'session.question'
  ]);
  const selected = (
    await api('GET', '/api/v1/account/capability-authorizations')
  ).capabilities.filter((capability: { id: string }) => allowed.has(capability.id));
  await api('POST', '/api/v1/account/capability-settings/batch', {
    enabled: true,
    items: selected.map(
      (capability: { id: string; settingsRevision: number; definitionDigest: string }) => ({
        capability: capability.id,
        revision: capability.settingsRevision,
        definitionDigest: capability.definitionDigest
      })
    )
  });
  const selection = (await api('POST', '/api/v1/projects/local-folder/choose', {})).selection;
  const project = (
    await api('POST', '/api/v1/projects/local-folder/create', {
      name: '业务编译验收源码',
      commandKey: 'business-source-project',
      selectionToken: selection.token
    })
  ).project;
  const draft = await api('POST', '/api/v1/session-drafts', {});
  const task = `请将 ${origin}/market/plugins 中查看“办公文档”插件名称和说明的操作做成可复用的 KeeCo 技能，保存为私有草稿，不发布。本次只读浏览，不安装、卸载或配置插件。关联项目是当前应用真实源码目录，可以读取 AppStorePage.tsx 和 AppStorePage.css 辅助理解。由你使用插件内置 Skill 引导，通过 Browser Use 探索实际页面、结合源码分析、编译并实际验证后保存产物；不要编写替代页面，不要伪造业务结果。任务无需额外参数。缺少支持时如实说明并保留证据。`;
  const turn = await api('POST', '/api/v1/session-inputs', {
    submissionToken: draft.submissionToken,
    kind: 'advance',
    projectId: project.id,
    text: task
  });
  report.sessionId = turn.sessionId;
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addCookies([{ name: cookieName, value: boot.token, url: origin }]);
  const page = await context.newPage();
  const pageErrors: string[] = [];
  report.pageErrors = pageErrors;
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(`${origin}/session/${turn.sessionId}`);
  let creations: { artifacts?: { entityId?: string; instruction?: string }[] }[] = [],
    workflows: BusinessWorkflowView[] = [];
  let lastProgress = 0;
  while (!stopRequested) {
    const runs = (
      await host.runtime.context.sqliteDatabase.query(
        'SELECT id FROM agent_runs WHERE session_id=?',
        [turn.sessionId]
      )
    ).rows;
    let settled = false;
    for (const row of runs) {
      for (const approval of (await api('GET', `/api/v1/runs/${row.id}/approvals`)).approvals) {
        if (approval.status !== 'pending') continue;
        await api('POST', `/api/v1/runs/${row.id}/approvals/${approval.callId}`, {
          requestDigest: approval.requestDigest,
          decision: allowed.has(approval.capabilityId) ? 'approved' : 'rejected'
        });
      }
      const run = await host.runs!.store.getRun(String(row.id));
      if (run && ['succeeded', 'failed', 'canceled'].includes(run.status)) {
        report.runStatus = run.status;
        report.runFailure = run.failure;
        report.output = run.output;
        settled = true;
      }
    }
    creations = (await api('GET', `/api/v1/sessions/${turn.sessionId}/creations`)).creations;
    workflows = (await api('GET', `/api/v1/sessions/${turn.sessionId}/business-workflows`))
      .workflows;
    if (Date.now() - lastProgress > 5000) {
      lastProgress = Date.now();
      await writeFile(
        join(output, 'progress.json'),
        JSON.stringify(
          { sessionId: turn.sessionId, calls: provider.calls, workflows, creations },
          null,
          2
        )
      );
      await writeFile(
        join(output, 'session-items.json'),
        JSON.stringify(await api('GET', `/api/v1/sessions/${turn.sessionId}/items`), null, 2)
      );
    }
    if (settled) break;
    await pause(500);
  }
  report.workflows = workflows;
  report.creations = creations;
  const items = await api('GET', `/api/v1/sessions/${turn.sessionId}/items`);
  await writeFile(join(output, 'session-items.json'), JSON.stringify(items, null, 2));
  await page.screenshot({ path: join(output, 'session.png'), fullPage: true });
  await writeFile(join(output, 'session.txt'), await page.locator('body').innerText());
  assert(
    workflows.some((workflow) => workflow.analyses.some((analysis) => analysis.sources.length > 0)),
    'Real Agent did not use authorized source analysis'
  );
  assert(
    workflows.some((workflow) =>
      workflow.executions.some((execution) => execution.status === 'passed')
    ),
    'Real Agent did not verify a compiled workflow'
  );
  assert(
    creations.some((creation) =>
      creation.artifacts?.some((artifact) => artifact.entityId && artifact.instruction)
    ),
    'Real Agent did not save a KeeCo Skill'
  );
  const receipts = items.items.flatMap(
    (item: { payload?: { kind?: string; tool?: string; detail?: string } }) => {
      if (
        item.payload?.kind !== 'tool' ||
        item.payload.tool !== 'business_web_workflow' ||
        !item.payload.detail
      )
        return [];
      try {
        const detail = JSON.parse(item.payload.detail);
        const args = JSON.parse(detail.parameters);
        const result = JSON.parse(detail.output);
        return result.isError === false ? [{ args, value: result.value }] : [];
      } catch {
        return [];
      }
    }
  );
  const guided = receipts.some(
    (receipt: { args: { operation?: string }; value?: { skill?: { name?: string } } }) =>
      receipt.args.operation === 'guide' && receipt.value?.skill?.name === 'business-system'
  );
  assert(guided, 'Real Agent did not load the packaged business-system Skill');
  const verifiedExports = receipts.filter(
    (receipt: {
      args: { operation?: string; id?: string; revision?: number };
      value?: { instruction?: string; evidence?: string[] };
    }) => {
      if (receipt.args.operation !== 'export' || !receipt.value?.instruction) return false;
      const workflow = workflows.find((workflow) => workflow.id === receipt.args.id);
      const revision = workflow?.revisions.find(
        (revision) => revision.revision === receipt.args.revision
      );
      return (
        revision?.evidenceIds.some((id) =>
          workflow?.analyses.some((analysis) => analysis.id === id && analysis.sources.length > 0)
        ) &&
        workflow?.executions.some(
          (execution) =>
            execution.revision === revision.revision &&
            execution.status === 'passed' &&
            receipt.value?.evidence?.includes(execution.id)
        )
      );
    }
  );
  const verifiedArtifacts = creations
    .flatMap((creation) => creation.artifacts ?? [])
    .filter(
      (artifact) =>
        artifact.entityId &&
        verifiedExports.some(
          (receipt: { value: { instruction: string } }) =>
            receipt.value.instruction === artifact.instruction
        )
    );
  assert(verifiedArtifacts.length > 0, 'Saved Skill does not match the verified compiled export');
  // The task asks for both fields. A mechanically valid plan checking only a
  // category heading or a description is not completion of that business goal.
  const coversBothFields = verifiedExports.some(
    (receipt: {
      value: {
        contract: {
          steps: {
            before?: { target: { name: string } }[];
            after?: { target: { name: string } }[];
          }[];
        };
        criteria: {
          assertion: { target: { name: string }; value?: { source: string; text?: string } };
        }[];
      };
    }) => {
      const assertions = [
        ...receipt.value.contract.steps.flatMap((step) => [
          ...(step.before ?? []),
          ...(step.after ?? [])
        ]),
        ...receipt.value.criteria.map((criterion) => criterion.assertion)
      ];
      return (
        assertions.some((assertion) =>
          ['办公文档', '办公文档 官方'].includes(assertion.target.name)
        ) &&
        receipt.value.criteria.some(
          ({ assertion }) =>
            assertion.value?.source === 'literal' &&
            assertion.value.text === '创建、检查和修改 Word、Excel 与 PowerPoint 文件。'
        )
      );
    }
  );
  assert(
    coversBothFields,
    'Verified plan does not cover both the requested plugin name and description'
  );
  report.verifiedArtifactIds = verifiedArtifacts.map((artifact) => artifact.entityId);
  report.packagedSkillLoaded = guided;
  report.passed = true;
} catch (error) {
  report.failure = String(error);
} finally {
  await browser?.close();
  await host?.close();
  await vite?.close();
  await provider?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2));
}
console.log(
  JSON.stringify({
    passed: report.passed,
    cleaned: report.cleaned,
    failure: report.failure,
    runStatus: report.runStatus
  })
);
if (!report.passed) process.exitCode = 1;

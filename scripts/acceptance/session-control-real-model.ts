/** Real-model verification over isolated Session, file, approval and decision owners. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { unzipSync, strFromU8 } from 'fflate';
import { configSchema } from '@keeco/config';
import { SqliteRunLedgerPort } from '@keeco/plugin-platform';
import { startPersonalLocal } from '../../apps/api/src/local-entry.js';
import { openConnectedCodingModel } from './connected-coding-model.js';

interface ApiResponse {
  data: { id: string };
  scopes: { kind: string; id: string }[];
  state: string;
  materials: { text: string; source: { revision: string }; reason: string }[];
  selection: { token: string };
  project: { id: string };
  revision: number;
  submissionToken: string;
  sessionId: string;
  session: { mainRunId: string | null };
  approvals: { actionable: boolean; callId: string; capabilityId: string }[];
  items: {
    id: string;
    status: string;
    point: string;
    payload?: {
      approval?: { callId: string };
      decision?: { id: string };
      memory?: { callItemId: string };
    };
  }[];
}
interface Report extends Record<string, unknown> {
  realModel: boolean;
  isolated: boolean;
  passed: boolean;
  cleaned: boolean;
  approvals: { tool: string; callId: string; visible: boolean; scoped: boolean }[];
  decisions: { id: string; point: string; visible: boolean; answered: boolean }[];
  pageErrors: string[];
  tools?: { name: string; outcome?: string | undefined }[];
}

const memoryScenario = process.argv.includes('--memory');
const presentationScenario = process.argv.includes('--presentation');
const evidence = resolve(
  process.argv.slice(2).find((value) => !value.startsWith('--')) ??
    (memoryScenario ? '.local/session-memory-real-model' : '.local/session-control-real-model')
);
const memoryPreference =
  '产品稳定性优先。未经真实运行验证，不宣称功能已完成。记忆与决策应作为会话事件按需展示，不常驻按钮。';
await mkdir(evidence, { recursive: true });
const root = await mkdtemp(join(tmpdir(), 'keeco-real-session-control-'));
const repository = join(root, 'project');
await mkdir(repository);
await writeFile(
  join(repository, 'priorities.md'),
  `# KeeCo 本轮要求\n\n优先恢复会话稳定性。工具名称来自正式资产目录，授权通过单独卡片处理。记忆和决策只作为会话事件按需显示。聊天和会议复用同一套会话能力，桌面、Web、Android、iOS 都要验证，手机在独立仿真环境联调。验收必须使用隔离数据库及附件目录，未经真实运行验证的能力不能宣称完成。\n`
);
const report: Report = {
  realModel: true,
  isolated: true,
  passed: false,
  cleaned: false,
  approvals: [],
  decisions: [],
  checks: [],
  pageErrors: []
};
let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
let provider: Awaited<ReturnType<typeof openConnectedCodingModel>> | undefined;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
let sessionId: string | undefined;
let page: import('playwright').Page | undefined;
try {
  provider = await openConnectedCodingModel(
    '/Users/zhpeng/.keeco-dev',
    process.env.ACCEPTANCE_MODEL_ID ?? 'sophnet/DeepSeek-V4-Flash'
  );
  report.model = provider.model.name;
  report.calls = provider.calls;
  const allocate = createServer();
  await new Promise<void>((done) => allocate.listen(0, '127.0.0.1', done));
  const port = (allocate.address() as { port: number }).port;
  await new Promise<void>((done) => allocate.close(() => done()));
  const origin = `http://127.0.0.1:${port}`;
  const key = randomBytes(32);
  const config = configSchema.parse({
    server: { port },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    identity: {
      mode: 'local-default',
      localOrigin: origin,
      cookieName: 'isolated_real_session_control'
    },
    dev: { ui: { upstream: 'http://127.0.0.1:25676' } },
    logging: { level: 'error' }
  });
  host = await startPersonalLocal(config, {
    admissionRuns: true,
    hostKey: {
      id: 'isolated-control',
      state: async () => 'available',
      current: async () => ({ keyId: 'isolated-control', key }),
      historical: async () => null,
      close: async () => {},
      chooseProjectDirectory: async () => repository
    }
  });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const api = async (path: string, data?: object, status = 200): Promise<ApiResponse> => {
    const result =
      data === undefined
        ? await context.request.get(origin + path)
        : await context.request.post(origin + path, { headers: { origin }, data });
    if (result.status() !== status)
      throw new Error(`api_${result.status()}:${path}:${await result.text()}`);
    return result.json();
  };
  await context.request.post(origin + '/api/v1/auth/local-default', {
    headers: { origin, 'x-keeco-local-bootstrap': '1' },
    data: {}
  });
  const supplied = await api(
    '/api/v1/model-providers?scope=own',
    {
      providerKey: 'isolated-control',
      name: '本轮真实模型验收',
      baseUrl: provider.baseUrl,
      apiKey: provider.apiKey
    },
    201
  );
  const model = (
    await api(
      '/api/v1/models?scope=own',
      {
        providerId: supplied.data.id,
        modelId: 'isolated-control',
        upstreamModelId: 'isolated-control',
        name: provider.model.name,
        protocol: 'openai.chat'
      },
      201
    )
  ).data;
  await api(`/api/v1/models/update?scope=own&id=${model.id}`, {
    contextLength: provider.model.contextLength,
    maxOutputTokens: 4096,
    protocolCapabilities: {
      'openai.chat': {
        parameterProfile: {
          revision: 'isolated-real-control-v1',
          assistantReasoning:
            provider.model.reasoningReplayProtocol === 'assistant-reasoning-v1' ? 'replay' : 'omit',
          controls: []
        }
      }
    }
  });
  await api('/api/self/v1/models/default', { defaultModelId: model.id });
  const directory = await api('/api/v1/projects/local-folder/choose', {});
  const project = (
    await api('/api/v1/projects/local-folder/create', {
      name: '本轮稳定性清单',
      selectionToken: directory.selection.token,
      commandKey: 'isolated-real-control-project'
    })
  ).project;
  const preferences = await api('/api/v1/account/decision-preferences');
  await api('/api/v1/account/decision-preferences', {
    completion: 'human',
    recovery: 'automatic',
    revision: preferences.revision
  });
  if (memoryScenario) {
    const scopes = (await api('/api/v1/memory/scopes')).scopes;
    const personal = scopes.find((scope) => scope.kind === 'personal');
    assert(personal, 'Personal memory scope exists');
    await api('/api/v1/memory/document', {
      scope: { kind: 'personal', id: personal.id },
      commandId: 'explicit-product-preferences',
      expectedRevision: 0,
      memory: { text: memoryPreference },
      enabled: true,
      private: true
    });
    report.memorySavedThroughOwner = true;
  }
  page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.goto(origin + '/');
  const skip = page.getByRole('button', { name: '先看看工作台', exact: true });
  if (await skip.isVisible().catch(() => false)) await skip.click();
  const draft = await api('/api/v1/session-drafts', {}, 201);
  const turn = await api(
    '/api/v1/session-inputs',
    {
      submissionToken: draft.submissionToken,
      projectId: project.id,
      kind: 'advance',
      modelId: model.id,
      text: presentationScenario
        ? '请阅读当前项目的 priorities.md，根据里面的要求制作一份四页的 PPT：封面、会话稳定性、多端聊天与会议、发布验收。内容保持简洁，明确这些是待验收要求，不能声称已经完成。请检查实际保存的页面内容，并导出可下载的 PPTX 文件后告诉我结果。'
        : '请阅读当前项目的 priorities.md，把里面的要求整理成一个简洁的发布前验收清单，保存为 release-checklist.md。按会话稳定性、多端聊天与会议、验收约束来分组；保留未验证项，不能声称这些事项已经完成。保存后重新读取文件核对，再告诉我结果。',
      executionOptions: { taskMode: 'execute', approvalMode: 'on_demand' }
    },
    202
  );
  sessionId = turn.sessionId;
  report.sessionId = sessionId;
  await page.goto(origin + `/session/${sessionId}`);
  if (await skip.isVisible().catch(() => false)) await skip.click();
  const waitForEvent = async (matches: (item: ApiResponse['items'][number]) => boolean) => {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const { items } = await api(`/api/v1/sessions/${sessionId}/items?limit=200`);
      if (items.some(matches)) return;
      await new Promise((done) => setTimeout(done, 200));
    }
    throw new Error('conversation_event_projection_timeout');
  };
  const approved = new Set<string>();
  let runId: string | undefined;
  const until = Date.now() + 8 * 60_000;
  while (Date.now() < until) {
    const detail = await api(`/api/v1/sessions/${sessionId}`);
    runId = detail.session.mainRunId ?? runId;
    report.runId = runId;
    if (runId) {
      const approvals = (await api(`/api/v1/runs/${runId}/approvals`)).approvals;
      for (const approval of approvals.filter(
        (entry) => entry.actionable && !approved.has(entry.callId)
      )) {
        await waitForEvent((item) => item.payload?.approval?.callId === approval.callId);
        const button = page.getByRole('button', { name: '仅本次允许', exact: true }).first();
        await button.waitFor({ state: 'visible' });
        if (approval.capabilityId === 'project.files.write') {
          await page.getByText('查看完整写入内容', { exact: true }).click();
          assert((await page.locator('.sess-dock-file-change pre').innerText()).length > 0);
          assert(
            await button.evaluate((element) => {
              const bounds = element.getBoundingClientRect();
              const dock = element.closest('.sess-dock')!.getBoundingClientRect();
              return bounds.top >= dock.top && bounds.bottom <= dock.bottom;
            }),
            'Approval actions stay visible while the full write is expanded'
          );
        }
        await page.screenshot({
          path: join(evidence, `approval-${approved.size + 1}.png`),
          fullPage: true
        });
        report.approvals.push({
          tool: approval.capabilityId,
          callId: approval.callId,
          visible: true,
          scoped: true
        });
        approved.add(approval.callId);
        await button.click();
        console.log(JSON.stringify({ stage: 'approved', tool: approval.capabilityId }));
      }
      const decisions = (await api(`/api/v1/sessions/${sessionId}/human-decisions`)).items;
      const pending = decisions.find((entry) => entry.status === 'pending');
      if (pending) {
        await waitForEvent((item) => item.payload?.decision?.id === pending.id);
        await page
          .getByRole('button', { name: '确认完成', exact: true })
          .waitFor({ state: 'visible' });
        await page.locator('.sess-live[data-kind="decision"]').waitFor({ state: 'visible' });
        assert.equal(await page.locator('.sess-live-elapsed').count(), 0);
        assert.equal(await page.locator('.sess-live-label').last().innerText(), '等待你的决策');
        await page.screenshot({ path: join(evidence, 'decision-desktop.png'), fullPage: true });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.screenshot({ path: join(evidence, 'decision-narrow.png'), fullPage: true });
        await page.getByRole('button', { name: '确认完成', exact: true }).click();
        report.decisions.push({
          id: pending.id,
          point: pending.point,
          visible: true,
          answered: true
        });
        console.log(JSON.stringify({ stage: 'decision-answered' }));
      }
      const run = await host.runs!.store.getRun(runId);
      if (run?.status === 'succeeded') break;
      if (run && ['failed', 'canceled'].includes(run.status))
        throw new Error(`run_${run.status}:${run.failure?.message ?? ''}`);
    }
    await new Promise((done) => setTimeout(done, 750));
  }
  assert(runId, 'Run was created');
  report.status = (await host.runs!.store.getRun(runId))?.status;
  const calls = await new SqliteRunLedgerPort(host.runtime.context.sqliteDatabase).loadCorrelations(
    runId
  );
  report.tools = calls
    .filter((call) => call.kind === 'tool')
    .map((call) => ({
      name: call.providerOrTool,
      outcome: call.receipt?.outcome,
      operation: call.intent?.arguments.operation
    }));
  // All documents and prompts in this fixture are synthetic, isolated test data.
  // Preserve actual rejected calls so a successful recovery cannot hide failures.
  await writeFile(
    join(evidence, 'failed-tool-calls.json'),
    JSON.stringify(
      calls.filter((call) => call.kind === 'tool' && call.receipt?.outcome === 'failed'),
      null,
      2
    ) + '\n'
  );
  assert.equal(
    report.status,
    'succeeded',
    'The real task must complete within the acceptance time budget'
  );
  if (presentationScenario) {
    const exported = calls.find(
      (call) =>
        (call.providerOrTool === 'office.export' ||
          (call.providerOrTool === 'session.office' &&
            call.intent?.arguments.operation === 'export')) &&
        call.receipt?.outcome === 'succeeded'
    );
    assert(exported, 'The model exported the actual presentation');
    const attachmentIds = new Set<string>();
    const inspectOutput = (value: unknown): void => {
      if (typeof value === 'string') {
        try {
          inspectOutput(JSON.parse(value));
        } catch {
          /* Ordinary tool text. */
        }
      } else if (Array.isArray(value)) value.forEach(inspectOutput);
      else if (value && typeof value === 'object') {
        for (const [key, child] of Object.entries(value)) {
          if (key === 'attachmentId' && typeof child === 'string') attachmentIds.add(child);
          else inspectOutput(child);
        }
      }
    };
    inspectOutput(exported.receipt?.result);
    assert.equal(attachmentIds.size, 1, 'Export identifies one authoritative attachment');
    const attachmentId = [...attachmentIds][0]!;
    const download = await context.request.get(
      origin +
        '/api/self/v1/agent-attachments/download?attachmentId=' +
        encodeURIComponent(attachmentId)
    );
    assert.equal(download.status(), 200);
    const anonymous = await fetch(
      origin +
        '/api/self/v1/agent-attachments/download?attachmentId=' +
        encodeURIComponent(attachmentId)
    );
    assert.equal(anonymous.status, 401, 'Exported presentation retains attachment ownership');
    const bytes = await download.body();
    const entries = unzipSync(bytes);
    const slides = Object.entries(entries).filter(([name]) =>
      /^ppt\/slides\/slide\d+\.xml$/.test(name)
    );
    assert.equal(slides.length, 4, 'The exported file contains the requested four slides');
    assert(
      slides.every(([, content]) => strFromU8(content).includes('<a:t>')),
      'Every slide contains saved text'
    );
    await writeFile(join(evidence, 'release-review.pptx'), bytes);
    report.presentation = {
      attachmentId,
      slides: slides.length,
      sizeBytes: bytes.length,
      downloaded: true,
      anonymousStatus: anonymous.status
    };
    if (process.argv.includes('--metadata-without-approval')) {
      const metadataCalls = calls.filter(
        (call) =>
          call.providerOrTool === 'office.capabilities' ||
          (call.providerOrTool === 'session.office' &&
            call.intent?.arguments.operation === 'capabilities')
      );
      assert(
        metadataCalls.every((call) => !approved.has(call.callId)),
        'Tool metadata does not request document permission'
      );
      report.metadataCallsObserved = metadataCalls.length;
      report.metadataDiscoveryWithoutApproval = metadataCalls.length > 0 ? true : null;
    }
  } else {
    const checklist = await readFile(join(repository, 'release-checklist.md'), 'utf8');
    await writeFile(join(evidence, 'release-checklist.md'), checklist);
    assert(checklist.length > 80, 'Model saved substantive content');
  }
  assert(report.approvals.length > 0, 'A real call required explicit approval');
  assert(report.decisions.length > 0, 'Human decision was answered');
  assert(
    provider.calls.every((call) => call.status === 'succeeded'),
    'All real provider requests completed successfully'
  );
  assert.equal(report.status, 'succeeded');
  assert(
    report.tools.some((tool) => tool.name === 'agent.capabilities' && tool.outcome === 'succeeded')
  );
  await page.locator('.sess-live').waitFor({ state: 'hidden', timeout: 15000 });
  await page
    .getByRole('button', { name: '停止', exact: true })
    .first()
    .waitFor({ state: 'hidden' });
  report.uiSettled = true;
  await page.screenshot({ path: join(evidence, 'completed-narrow.png'), fullPage: true });
  if (memoryScenario) {
    const memoryItems = (await api(`/api/v1/sessions/${sessionId}/items?limit=200`)).items.filter(
      (item) => item.payload?.memory?.callItemId
    );
    assert(memoryItems.length > 0, 'Real model invocation projects memory events');
    const records = [];
    for (const item of memoryItems) {
      const tracePath: string = `/api/v1/sessions/${sessionId}/memory-calls/${encodeURIComponent(item.payload!.memory!.callItemId)}`;
      const record = await api(tracePath);
      assert.equal(record.state, 'entered');
      assert(
        record.materials.some((material) => material.text === memoryPreference),
        'Persisted model input contains the authorized preference'
      );
      const unauthorized: Response = await fetch(origin + tracePath);
      assert.equal(unauthorized.status, 401, 'Memory inspection requires current authentication');
      records.push({
        itemId: item.id,
        state: record.state,
        revisions: record.materials.map((material) => material.source.revision),
        unauthorizedStatus: unauthorized.status
      });
    }
    report.memoryEvents = records;
    const processToggle = page.locator('.sess-process-toggle').first();
    if ((await processToggle.getAttribute('aria-expanded')) === 'false')
      await processToggle.click();
    const event = page.locator('.sess-memory-event').first();
    await event.waitFor({ state: 'visible' });
    assert.equal(await page.getByRole('button', { name: '使用的记忆', exact: true }).count(), 0);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await event.locator('summary').focus();
      await page.keyboard.press('Enter');
      await event.getByText(memoryPreference, { exact: true }).waitFor();
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.screenshot({ path: join(evidence, `memory-event-${width}.png`), fullPage: true });
      await event.locator('summary').focus();
      await page.keyboard.press('Enter');
    }
  }
  report.passed = true;
} catch (error) {
  if (host && typeof report.runId === 'string') {
    try {
      const calls = await new SqliteRunLedgerPort(
        host.runtime.context.sqliteDatabase
      ).loadCorrelations(report.runId);
      report.status = (await host.runs!.store.getRun(report.runId))?.status;
      report.tools = calls
        .filter((call) => call.kind === 'tool')
        .map((call) => ({
          name: call.providerOrTool,
          outcome: call.receipt?.outcome
        }));
      await writeFile(
        join(evidence, 'failed-tool-calls.json'),
        JSON.stringify(
          calls.filter((call) => call.kind === 'tool' && call.receipt?.outcome === 'failed'),
          null,
          2
        ) + '\n'
      );
    } catch {
      report.ledgerCaptureFailed = true;
    }
  }
  if (page) {
    await page.screenshot({ path: join(evidence, 'failure.png'), fullPage: true }).catch(() => {});
    await writeFile(
      join(evidence, 'failure-dom.txt'),
      await page
        .locator('body')
        .innerText()
        .catch(() => '')
    );
  }
  report.failure = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await provider?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(
    JSON.stringify({
      evidence,
      passed: report.passed,
      cleaned: report.cleaned,
      failure: report.failure ?? null
    })
  );
}

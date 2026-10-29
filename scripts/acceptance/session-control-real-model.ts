/** Real-model verification over isolated Session, file, approval and decision owners. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, type Response as BrowserResponse } from 'playwright';
import { unzipSync, strFromU8 } from 'fflate';
import { configSchema } from '@keeco/config';
import { SqliteRunLedgerPort } from '@keeco/plugin-platform';
import { startPersonalLocal } from '../../apps/api/src/local-entry.js';
import { openConnectedCodingModel } from './connected-coding-model.js';

interface ApiResponse {
  data: { id: string };
  offer?: { canAllowTask: boolean; accountAuthorized: boolean };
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
      questionId?: string;
      blocking?: string;
      status?: string;
      answered?: boolean;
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
const approvalOptionsFailureScenario = process.argv.includes('--approval-options-failure');
const authorizationCenterScenario = process.argv.includes('--authorization-center');
const homeApprovalsScenario =
  process.argv.includes('--home-approvals') || approvalOptionsFailureScenario || authorizationCenterScenario;
const mobileHomeScenario = process.argv.includes('--mobile-home');
const stopScenario = process.argv.includes('--stop');
const feedbackScenario = process.argv.includes('--feedback');
const productMetricsScenario =
  process.argv.includes('--product-metrics') ||
  mobileHomeScenario ||
  homeApprovalsScenario ||
  stopScenario ||
  feedbackScenario;
const questionScenario =
  !stopScenario && (process.argv.includes('--question') || productMetricsScenario);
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
    dev: { ui: { upstream: process.env.ACCEPTANCE_UI_UPSTREAM ?? 'http://127.0.0.1:5173' } },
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
        ? await context.request.get(origin + path, { maxRetries: 2 })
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
  const prompt =
    (questionScenario
      ? '在开始文件工作前，必须先通过 session.question 提出一个阻塞当前任务的问题，询问清单使用中文还是英文，等待我回答后继续。不要自行选择语言。'
      : '') +
    (presentationScenario
      ? '请阅读当前项目的 priorities.md，根据里面的要求制作一份四页的 PPT：封面、会话稳定性、多端聊天与会议、发布验收。内容保持简洁，明确这些是待验收要求，不能声称已经完成。请检查实际保存的页面内容，并导出可下载的 PPTX 文件后告诉我结果。'
      : '请阅读当前项目的 priorities.md，把里面的要求整理成一个简洁的发布前验收清单，保存为 release-checklist.md。按会话稳定性、多端聊天与会议、验收约束来分组；保留未验证项，不能声称这些事项已经完成。保存后重新读取文件核对，再告诉我结果。');
  if (productMetricsScenario) {
    await page.goto(origin + `/session?project=${encodeURIComponent(project.id)}&compose=1`);
    const input = page.getByRole('textbox', { name: '消息输入' });
    await input.fill(prompt);
    const accepted = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/v1/session-inputs') &&
        response.request().method() === 'POST' &&
        response.status() === 202
    );
    await input.press('Enter');
    sessionId = ((await (await accepted).json()) as { sessionId: string }).sessionId;
  } else {
    const draft = await api('/api/v1/session-drafts', {}, 201);
    const turn = await api(
      '/api/v1/session-inputs',
      {
        submissionToken: draft.submissionToken,
        projectId: project.id,
        kind: 'advance',
        modelId: model.id,
        text: prompt,
        executionOptions: { taskMode: 'execute', approvalMode: 'on_demand' }
      },
      202
    );
    sessionId = turn.sessionId;
  }
  report.sessionId = sessionId;
  await page.goto(origin + `/session/${sessionId}`);
  if (await skip.isVisible().catch(() => false)) await skip.click();
  if (stopScenario) {
    let pending: { runId: string; callId: string; capabilityId: string } | undefined;
    const deadline = Date.now() + 120_000;
    while (!pending && Date.now() < deadline) {
      const detail = await api(`/api/v1/sessions/${sessionId}`);
      const currentRun = detail.session.mainRunId;
      if (currentRun) {
        const approval = (await api(`/api/v1/runs/${currentRun}/approvals`)).approvals.find(
          (row) => row.actionable
        );
        if (approval)
          pending = {
            runId: currentRun,
            callId: approval.callId,
            capabilityId: approval.capabilityId
          };
      }
      if (!pending) await new Promise((done) => setTimeout(done, 250));
    }
    assert(pending, 'Actual model reached a pending tool approval');
    report.runId = pending.runId;
    report.stopApproval = pending;
    assert(provider.calls.length > 0, 'At least one actual gateway model call occurred');
    await page
      .getByRole('button', { name: /^(仅本次允许|本任务允许)$/ })
      .first()
      .waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: join(evidence, 'before-stop-narrow.png'), fullPage: true });
    const stop = page.getByRole('button', { name: '中断执行', exact: true });
    await stop.waitFor();
    const [stopped] = await Promise.all([
      page.waitForResponse(
        (reply) =>
          reply.request().method() === 'POST' &&
          new URL(reply.url()).pathname === `/api/v1/sessions/${sessionId}/controls`
      ),
      stop.press('Enter')
    ]);
    assert.equal(stopped.status(), 202);
    const receipt = (await stopped.json()) as { outcome: string; runId: string | null };
    assert(['stopping', 'stopped'].includes(receipt.outcome));
    assert.equal(receipt.runId, pending.runId);
    report.stopReceipt = receipt;
    const untilStopped = Date.now() + 60_000;
    while (Date.now() < untilStopped) {
      report.status = (await host.runs!.store.getRun(pending.runId))?.status;
      if (report.status === 'canceled') break;
      await new Promise((done) => setTimeout(done, 250));
    }
    assert.equal(report.status, 'canceled', 'The authority confirms cancellation');
    const correlations = await new SqliteRunLedgerPort(
      host.runtime.context.sqliteDatabase
    ).loadCorrelations(pending.runId);
    assert(
      !correlations.some(
        (call) => call.callId === pending!.callId && call.receipt?.outcome === 'succeeded'
      ),
      'The unapproved operation did not execute successfully'
    );
    const samples = () =>
      host!.runtime.monitor
        .snapshot()
        .events.filter((event) => event.name.startsWith('rum.product_metric.task_'));
    const untilMeasured = Date.now() + 15_000;
    while (
      !samples().some((event) => event.name === 'rum.product_metric.task_abandoned') &&
      Date.now() < untilMeasured
    )
      await new Promise((done) => setTimeout(done, 200));
    for (const name of ['task_canceled', 'task_abandoned'])
      assert.equal(
        samples().filter((event) => event.name === `rum.product_metric.${name}`).length,
        1,
        name
      );
    assert(!samples().some((event) => event.name === 'rum.product_metric.task_succeeded'));
    await Promise.all([
      page.waitForResponse(
        (reply) =>
          reply.request().method() === 'GET' &&
          new URL(reply.url()).pathname === `/api/v1/sessions/${sessionId}`
      ),
      page.reload()
    ]);
    await page.getByRole('textbox', { name: '消息输入' }).waitFor();
    await page.screenshot({ path: join(evidence, 'after-stop-narrow.png'), fullPage: true });
    for (const name of ['task_canceled', 'task_abandoned'])
      assert.equal(
        samples().filter((event) => event.name === `rum.product_metric.${name}`).length,
        1,
        `reload ${name}`
      );
    report.productMetrics = samples().map(({ name, message }) => ({ name, message }));
  } else {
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
    const answeredQuestions = new Set<string>();
    let runId: string | undefined;
    const until = Date.now() + 8 * 60_000;
    while (Date.now() < until) {
      const detail = await api(`/api/v1/sessions/${sessionId}`);
      runId = detail.session.mainRunId ?? runId;
      report.runId = runId;
      if (questionScenario) {
        const entries = (await api(`/api/v1/sessions/${sessionId}/items?limit=200`)).items;
        const question = entries.find(
          (entry) =>
            entry.payload?.questionId &&
            entry.payload.blocking === 'run' &&
            !entry.payload.answered &&
            !['answered', 'resolved'].includes(entry.payload.status ?? '') &&
            !answeredQuestions.has(entry.payload.questionId)
        );
        if (question?.payload?.questionId) {
          const card = page.getByRole('article', { name: '待回应问题', exact: true });
          await card.waitFor();
          await page
            .locator('.sess-live[data-kind="question"] [data-product-status="task:waiting"]')
            .waitFor();
          await page.locator('.sess-status [data-product-status="task:waiting"]').waitFor();
          assert.equal(await page.locator('.sess-live-elapsed').count(), 0);
          for (const width of [1440, 390]) {
            await page.setViewportSize({ width, height: 900 });
            assert(
              await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
            );
            await page.screenshot({
              path: join(evidence, `question-${width}.png`),
              fullPage: true
            });
          }
          if (productMetricsScenario) {
            await page.setViewportSize({ width: mobileHomeScenario ? 390 : 1440, height: 1000 });
            const pendingRead = (url: URL) =>
              url.pathname.endsWith('/sessions') && url.searchParams.get('limit') === '50';
            if (mobileHomeScenario) {
              // Only interrupt the read transport; all task/model responses remain real.
              await page.route(pendingRead, (route) =>
                route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
              );
            }
            await page.goto(origin + '/');
            if (mobileHomeScenario) {
              // Shared GET recovery waits up to 30 seconds before surfacing a persistent failure.
              await page
                .getByText('会话待办读取失败', { exact: false })
                .waitFor({ timeout: 45_000 });
              const draft = page.getByRole('textbox', { name: '消息输入' });
              await draft.fill('保留这份未发送的草稿');
              assert.equal(await page.getByText('暂时没有需要你处理的事项').count(), 0);
              await page.unroute(pendingRead);
              await page
                .locator('.home-attention')
                .getByRole('button', { name: '重试', exact: true })
                .focus();
              await page.keyboard.press('Enter');
              await page.locator('.home-pending-question').waitFor();
              assert.equal(await draft.inputValue(), '保留这份未发送的草稿');
              report.mobileHomeReadFailureRecovered = true;
              await page.getByRole('button', { name: '搜索会话', exact: true }).focus();
              await page.keyboard.press('Enter');
              await page.getByRole('button', { name: '关闭搜索', exact: true }).click();
              assert.equal(await draft.inputValue(), '保留这份未发送的草稿');
              for (const width of [390, 320, 1440, 390]) {
                await page.setViewportSize({ width, height: 900 });
                await page.waitForFunction(
                  compact => Boolean(document.querySelector('.workspace-home-compact')) === compact,
                  width < 768
                );
                await page.locator('.home-pending-question').waitFor();
                assert(
                  await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
                );
                assert.equal(
                  await page.getByRole('textbox', { name: '消息输入' }).inputValue(),
                  '保留这份未发送的草稿'
                );
                if (width < 768) {
                  const attention = await page.locator('.home-attention').boundingBox();
                  const agenda = await page.locator('.home-planner').boundingBox();
                  assert(
                    attention && agenda && attention.y < agenda.y,
                    'Attention precedes the agenda on mobile'
                  );
                  assert(attention.y < 450, 'Attention is visible on the first mobile screen');
                }
                await page.screenshot({
                  path: join(evidence, `home-question-${width}.png`),
                  fullPage: true
                });
              }
              report.mobileHomeDraftPreserved = true;
            }
            await page
              .locator('.home-pending-question')
              .getByRole('button', { name: '去回答', exact: true })
              .focus();
            await page.keyboard.press('Enter');
          }
          await card.getByRole('textbox').fill('使用中文。');
          await card.getByRole('button', { name: '回答', exact: true }).focus();
          await page.keyboard.press('Enter');
          answeredQuestions.add(question.payload.questionId);
          report.answeredQuestions = [...answeredQuestions];
          if (productMetricsScenario) {
            await card.waitFor({ state: 'hidden' });
            await page.goto(origin + `/session/${sessionId}`);
          }
          await page.locator('.sess-live[data-kind="question"]').waitFor({ state: 'hidden' });
          await page.setViewportSize({ width: 1440, height: 1000 });
        }
      }
      if (runId) {
        const approvals = (await api(`/api/v1/runs/${runId}/approvals`)).approvals;
        for (const approval of approvals.filter(
          (entry) => entry.actionable && !approved.has(entry.callId)
        )) {
          await waitForEvent((item) => item.payload?.approval?.callId === approval.callId);
          await page.locator('.sess-live [data-product-status="task:waiting"]').waitFor();
          await page.locator('.sess-status [data-product-status="task:waiting"]').waitFor();
          let taskGrant = false;
          if (homeApprovalsScenario) {
            const { offer } = await api(
              `/api/v1/runs/${runId}/approvals/${approval.callId}/persistent-offer`
            );
            taskGrant = !!offer?.canAllowTask && !offer.accountAuthorized;
            await page.setViewportSize({
              width: [1440, 390, 320][approved.size % 3]!,
              height: 1000
            });
            const testOptions = approvalOptionsFailureScenario && approved.size === 0;
            const optionsPath = `/api/v1/runs/${runId}/approvals/${approval.callId}/persistent-offer`;
            const optionsRoute = (url: URL) => url.pathname === optionsPath;
            let releaseRead: (() => void) | undefined;
            if (testOptions) {
              const hold = new Promise<void>((resolve) => {
                releaseRead = resolve;
              });
              await page.route(optionsRoute, async (route) => {
                await hold;
                await route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
              });
            }
            await page.goto(origin + (authorizationCenterScenario ? '/authorizations?view=waiting' : '/'));
            const homeCard = page.locator('.home-pending-approval').first();
            await homeCard.waitFor();
            if (testOptions) {
              try {
                await homeCard.getByText('正在读取授权选项…', { exact: true }).waitFor();
                for (const label of ['仅本次允许', '本任务允许', '以后都允许'])
                  assert.equal(
                    await homeCard.getByRole('button', { name: label, exact: true }).count(),
                    0
                  );
                assert(
                  await homeCard.getByRole('button', { name: '拒绝', exact: true }).isEnabled()
                );
              } finally {
                releaseRead?.();
              }
              await homeCard
                .getByText('授权选项暂时无法读取。', { exact: false })
                .waitFor({ timeout: 45_000 });
              for (const label of ['仅本次允许', '本任务允许', '以后都允许'])
                assert.equal(
                  await homeCard.getByRole('button', { name: label, exact: true }).count(),
                  0
                );
              await page.screenshot({
                path: join(evidence, 'approval-options-failed.png'),
                fullPage: true
              });
              await page.unroute(optionsRoute);
              await homeCard.getByRole('button', { name: '重试', exact: true }).focus();
              await page.keyboard.press('Enter');
              report.approvalOptionsRecovery = true;
            }
          }
          const button = homeApprovalsScenario
            ? page
                .locator('.home-pending-approval')
                .getByRole('button', { name: taskGrant ? '本任务允许' : '仅本次允许', exact: true })
                .first()
            : page.getByRole('button', { name: /^(仅本次允许|本任务允许)$/ }).first();
          await button.waitFor({ state: 'visible' });
          if (homeApprovalsScenario) {
            for (const width of [1440, 390, 320]) {
              await page.setViewportSize({ width, height: 1000 });
              await button.waitFor({ state: 'visible' });
              await button.focus();
              assert(
                await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
              );
              await page.screenshot({
                path: join(evidence, `home-approval-${approved.size + 1}-${width}.png`),
                fullPage: true
              });
            }
          }
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
          if (approval.capabilityId === 'project.files.write') {
            await page.getByRole('button', { name: /写入内容，查看全文/ }).focus();
            await page.locator('.keeco-review-full').waitFor({ state: 'visible' });
            assert((await page.locator('.keeco-review-full').innerText()).length > 0);
            assert(
              await button.evaluate((element) => {
                const bounds = element.getBoundingClientRect();
                const dock = element.closest('.sess-dock')!.getBoundingClientRect();
                return bounds.top >= dock.top && bounds.bottom <= dock.bottom;
              }),
              'Approval actions stay visible while the full write is expanded'
            );
            await page.keyboard.press('Escape');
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
          if (homeApprovalsScenario) {
            const card = await page.locator('.home-pending-approval').first().elementHandle();
            const response: Promise<BrowserResponse> = page.waitForResponse(
              (reply) =>
                reply.request().method() === 'POST' &&
                reply.url().includes(approval.callId) &&
                reply.url().includes(taskGrant ? '/remember' : '/permissions/')
            );
            await button.focus();
            await page.keyboard.press('Enter');
            const decided = await response;
            assert.equal(decided.status(), 200);
            if (taskGrant) assert.equal(decided.request().postDataJSON().taskOnly, true);
            await page.waitForFunction((element) => !element?.isConnected, card);
            await page.goto(origin + `/session/${sessionId}`);
            report.homeApprovals = Number(report.homeApprovals ?? 0) + 1;
            if (authorizationCenterScenario)
              report.authorizationCenterApprovals = Number(report.authorizationCenterApprovals ?? 0) + 1;
          } else await button.click();
          approved.add(approval.callId);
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
          assert.equal(await page.locator('.sess-live-label').last().innerText(), '等你确认');
          await page.screenshot({ path: join(evidence, 'decision-desktop.png'), fullPage: true });
          await page.setViewportSize({ width: 390, height: 844 });
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
          await page.screenshot({ path: join(evidence, 'decision-narrow.png'), fullPage: true });
          await page.getByRole('button', { name: '确认完成', exact: true }).focus();
          await page.keyboard.press('Enter');
          report.decisions.push({
            id: pending.id,
            point: pending.point,
            visible: true,
            answered: true
          });
          console.log(JSON.stringify({ stage: 'decision-answered' }));
        }
        const run = await host.runs!.store.getRun(runId);
        if (run?.status === 'succeeded' && (!questionScenario || report.decisions.length > 0))
          break;
        if (run && ['failed', 'canceled'].includes(run.status))
          throw new Error(`run_${run.status}:${run.failure?.message ?? ''}`);
      }
      await new Promise((done) => setTimeout(done, 750));
    }
    assert(runId, 'Run was created');
    report.status = (await host.runs!.store.getRun(runId))?.status;
    const calls = await new SqliteRunLedgerPort(
      host.runtime.context.sqliteDatabase
    ).loadCorrelations(runId);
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
    if (questionScenario)
      assert(answeredQuestions.size > 0, 'A real blocking question was answered through the UI');
    assert(
      provider.calls.every((call) => call.status === 'succeeded'),
      'All real provider requests completed successfully'
    );
    assert.equal(report.status, 'succeeded');
    assert(
      report.tools.some(
        (tool) => tool.name === 'agent.capabilities' && tool.outcome === 'succeeded'
      )
    );
    await page.locator('.sess-live').waitFor({ state: 'hidden', timeout: 15000 });
    await page
      .getByRole('button', { name: '停止', exact: true })
      .first()
      .waitFor({ state: 'hidden' });
    report.uiSettled = true;
    if (productMetricsScenario) {
      const required = [
        'first_message_ms',
        'approval_shown',
        'approval_handled',
        'approval_wait_ms',
        'question_shown',
        'question_handled',
        'question_wait_ms',
        'decision_shown',
        'decision_handled',
        'decision_wait_ms',
        'attention_opened',
        'attention_handled',
        'task_succeeded',
        'task_interventions'
      ];
      const samples = () =>
        host!.runtime.monitor
          .snapshot()
          .events.filter((event) => event.name.startsWith('rum.product_metric.'));
      const until = Date.now() + 15_000;
      while (
        Date.now() < until &&
        required.some(
          (name) => !samples().some((event) => event.name === `rum.product_metric.${name}`)
        )
      )
        await new Promise((done) => setTimeout(done, 250));
      report.productMetrics = samples().map(({ name, message }) => ({ name, message }));
      report.taskObservationState = await page.evaluate(() =>
        JSON.parse(sessionStorage.getItem('keeco.product-tasks.v2') ?? '[]')
      );
      for (const name of required)
        assert(
          samples().some((event) => event.name === `rum.product_metric.${name}`),
          `Real ingress recorded ${name}`
        );
      assert.equal(
        samples().filter((event) => event.name === 'rum.product_metric.first_message_ms').length,
        1
      );
      assert.equal(
        samples().filter((event) => event.name === 'rum.product_metric.question_handled').length,
        1
      );
      const terminal = samples().filter(
        (event) => event.name === 'rum.product_metric.task_succeeded'
      );
      assert.equal(terminal.length, 1, 'The actual completed run is counted once');
      const count = approved.size + answeredQuestions.size + report.decisions.length;
      assert(
        samples().some(
          (event) =>
            event.name === 'rum.product_metric.task_interventions' &&
            event.message === `task_interventions=${count} on app (browser observation)`
        ),
        'The task count agrees with distinct actual approvals, questions and decisions'
      );
      await page.reload();
      await page.getByRole('textbox', { name: '消息输入' }).waitFor();
      await page.waitForFunction(
        () => !document.querySelector('.sess-status [data-product-status="loading:loading"]')
      );
      assert.equal(
        samples().filter((event) => event.name === 'rum.product_metric.task_succeeded').length,
        1,
        'Reopening completed history does not count a second completion'
      );
      if (feedbackScenario) {
        const feedbackPage = page;
        const problemSamples = () =>
          samples().filter(
            (event) => event.name === 'rum.product_metric.task_succeeded_reported_problem'
          );
        const openFeedback = async () => {
          await feedbackPage.getByRole('button', { name: '点踩', exact: true }).last().click();
          const dialog = feedbackPage.getByRole('dialog', { name: '提交反馈' });
          await dialog.getByRole('button', { name: '代码/输出有误', exact: true }).waitFor();
          await dialog.getByRole('status').waitFor({ state: 'hidden' });
          return dialog;
        };
        let dialog = await openFeedback();
        assert.equal(problemSamples().length, 0, 'Opening feedback is not a confirmed report');
        await dialog.getByRole('button', { name: '代码/输出有误', exact: true }).click();
        await dialog
          .getByRole('textbox', { name: '反馈详情（选填）' })
          .fill('隔离验收：核验负反馈保存与完成状态观测关联。');
        const submitFeedback = async () => {
          const [saved] = await Promise.all([
            feedbackPage.waitForResponse(
              (response) =>
                response.request().method() === 'POST' &&
                new URL(response.url()).pathname.endsWith('/feedback')
            ),
            dialog.getByRole('button', { name: '提交', exact: true }).press('Enter')
          ]);
          assert.equal(saved.status(), 200);
          await dialog.waitFor({ state: 'hidden' });
          return ((await saved.json()) as { feedback: { id: string; rating: string } }).feedback;
        };
        const saved = await submitFeedback();
        assert.equal(saved.rating, 'down');
        const feedbackDeadline = Date.now() + 15_000;
        while (!problemSamples().length && Date.now() < feedbackDeadline)
          await new Promise((done) => setTimeout(done, 250));
        assert.equal(
          problemSamples().length,
          1,
          'Confirmed problem feedback is associated with the completed task'
        );
        await page.reload();
        dialog = await openFeedback();
        assert.equal(
          await dialog
            .getByRole('button', { name: '代码/输出有误', exact: true })
            .getAttribute('aria-pressed'),
          'true'
        );
        assert.equal(
          (await submitFeedback()).id,
          saved.id,
          'Resubmission retains the authoritative feedback identity'
        );
        assert.equal(
          problemSamples().length,
          1,
          'Reload and repeated feedback do not duplicate the task sample'
        );
        report.feedback = {
          saved: true,
          restored: true,
          resubmitted: true,
          taskSamples: problemSamples().length
        };
        report.productMetrics = samples().map(({ name, message }) => ({ name, message }));
      }
    }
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
        await page.screenshot({
          path: join(evidence, `memory-event-${width}.png`),
          fullPage: true
        });
        await event.locator('summary').focus();
        await page.keyboard.press('Enter');
      }
    }
  }
  assert.deepEqual(report.pageErrors, []);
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

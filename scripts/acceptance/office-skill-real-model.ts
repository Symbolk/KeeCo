/** Isolated real-model evaluation for the Office authoring skills.
 * Deterministic checks prove file structure only.
 */
import { acceptancePath } from './acceptance-location.mjs';
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { unzipSync, strFromU8 } from 'fflate';
import { configSchema } from '@keeco/config';
import { SqliteRunLedgerPort } from '@keeco/plugin-platform';
import { startPersonalLocal } from '../../apps/api/src/local-entry.js';
import { openConnectedCodingModel } from './connected-coding-model.js';
import { createNodeHost } from '../../packages/plugins/src/builtin/office/kernel/src/node-host.js';
import { openDocument } from '../../packages/plugins/src/builtin/office/kernel/src/document.js';
import { textOccupancy } from '../../packages/plugins/src/builtin/office/kernel/src/model.js';
import { calculateSheetCells } from '../../packages/plugins/src/builtin/office/service/src/xlsx-calculation.js';
import {
  docxStructureFailures,
  officeSkillEvaluationTasks,
  pptStructureFailures,
  templatePartFailures,
  xlsxStructureFailures
} from '../../packages/plugins/src/builtin/office/evaluation.js';

interface SkillRow {
  id: string;
  key?: string;
  latestRevisionId?: string;
}
interface ApprovalRow {
  callId: string;
  capabilityId: string;
  requestDigest?: string;
  actionable?: boolean;
}
interface QuestionRow {
  questionId: string;
  status: string;
  options?: (string | { id?: string; label?: string; imageAttachmentId?: string })[] | null;
}
interface DecisionRow {
  id: string;
  status: string;
  digest: string;
  candidates: string[];
  choice: string | null;
}
interface RunBody {
  run?: { status?: string; failure?: unknown };
}
interface SessionBody {
  session?: { mainRunId?: string | null };
}

const TASKS = {
  'quarterly-pptx': {
    skill: 'builtin.office.report-pptx',
    format: 'pptx' as const,
    minutes: 25,
    prompt:
      '不要提问。请做一份恰好 10 页的季度汇报 PPT，每页一个结论，标题必须逐字为：季度经营回顾、收入与利润、成本结构、重点客户、产品进展、交付风险、团队与产能、下季目标、需要的决定、谢谢。每页正文用短句。时间线每条不超过 12 个字。指标卡只写标签和数字。用 startgeneration 保存大纲，再按页 generatepage，不要用 compose 或 transact 插页。计划外的起始页只用 deleteSlide 删除。生成后 inspect，页数必须是 10，超出 estimatedMaxLines 的文本框先改再 export。'
  },
  'proposal-docx': {
    skill: 'builtin.office.word-report',
    format: 'docx' as const,
    minutes: 15,
    prompt:
      '不要提问。请写一份 Word 方案，标题结构必须逐字为：标题“产品方案”，一级标题依次为“背景”“方案”“结论”。背景写清当前问题，方案写清做法，结论写清下一步。用 create 保存标题和第一节，之后每节单独 transact 追加。结束前 inspect 核对，再 export。'
  },
  'theme-guide-path': {
    skill: 'builtin.office.theme-guide',
    format: 'pptx' as const,
    minutes: 25,
    prompt:
      '请帮我做一份恰好三页的季度经营汇报，标题依次为“季度回顾”“经营结果”“下季计划”，收入120、成本45。先给我两到三个带实际封面预览的主题选项，让我选择后再生成。完成后再让我选择一种不同主题，先预览换主题的结果，确认后按新主题重排，保留三页标题和数字。最后存为名为“季度经营复用模板”的个人内容模板，检查并导出 PPT。每个需要我决定的步骤都用共享选择题，不要替我选择。'
  },
  'finance-xlsx': {
    skill: 'builtin.office.excel-table',
    format: 'xlsx' as const,
    minutes: 15,
    prompt:
      '不要提问。请做一张财务汇总表并 export。表头 A1=项目、B1=金额。A2=收入、B2=120；A3=成本、B3=45；A4=利润、B4 公式为 =B2-B3；A5=税率、B5=0.1；A6=税后、B6 公式为 =B4*(1-B5)。利润和税后只能是公式，不能写成计算结果。写入后 inspect 计算状态，再 export。'
  },
  'finance-template-xlsx': {
    skill: 'builtin.office.excel-table',
    format: 'xlsx' as const,
    minutes: 15,
    prompt:
      '不要提问。使用名为“汇总表”的内置 Excel 内容模板，先 listtemplates 再从该模板 create。只填写输入区域 B2=120、C2=100、B3=45、C3=40；不要修改表头、行标题、公式及样式。保留 D2、D3、B4、C4、D4 的原公式并重算，结果应为20、5、165、140、25。inspect 核对，render 检查，再 export。'
  },
  'weekly-template-pptx': {
    skill: 'builtin.office.template-pptx',
    format: 'pptx' as const,
    minutes: 20,
    prompt:
      '不要提问。用名称为「周报」的内容模板做一份周报。先 listtemplates（kind=template，format=pptx）再按该模板 create。全程 designMode=preserveTemplate，不要换主题，不要新增版式。六页标题必须逐字为：本周工作、目录、本周完成、关键数字、下周安排、谢谢。每页只改占位符文字。生成后 inspect，页数必须是 6，再 export。'
  },
  'notice-docx': {
    skill: 'builtin.office.official-doc',
    format: 'docx' as const,
    minutes: 15,
    prompt:
      '不要提问。用名称为「公文」的模板写一份通知。发文机关=办公室，发文字号=办字〔2026〕1号，标题=关于启用周报模板的通知，主送机关=各部门，正文写一件事，落款=办公室，成文日期=2026年10月30日。先 listtemplates 再按该模板 create。保留版头、发文字号、标题、层级、落款和日期这些段落。inspect 核对后再 export。'
  }
} as const;

if (officeSkillEvaluationTasks.some((entry) => !(entry.id in TASKS)))
  throw new Error('office_evaluation_runner_missing_task');
if (process.argv.includes('--list')) {
  console.log(JSON.stringify(officeSkillEvaluationTasks, null, 2));
  process.exit(0);
}

const requested = process.argv.slice(2).filter((value) => !value.startsWith('--'));
if (requested.length > 2 || (requested.length === 2 && !(requested[1]! in TASKS)))
  throw new Error(`unknown_office_evaluation_task:${requested[1] ?? ''}`);
const taskId = requested.find((value) => value in TASKS) ?? 'finance-xlsx';
const task = TASKS[taskId as keyof typeof TASKS];
const evidence = resolve(
  requested.find((value) => !(value in TASKS)) ?? `.local/office-skill-real/${taskId}`
);

const report: Record<string, unknown> = {
  taskId,
  skill: task.skill,
  format: task.format,
  realModel: false,
  isolated: true,
  passed: false,
  cleaned: false,
  templateBlocked: [] as string[],
  structureFailures: [] as string[],
  approvals: [] as { callId: string; capabilityId: string }[],
  questionsAnswered: [] as string[],
  decisionsAnswered: [] as string[]
};

await mkdir(evidence, { recursive: true });
const root = await mkdtemp(join(tmpdir(), 'keeco-office-skill-real-'));
const repository = join(root, 'project');
await mkdir(repository);
let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
let provider: Awaited<ReturnType<typeof openConnectedCodingModel>> | undefined;

try {
  provider = await openConnectedCodingModel(
    acceptancePath(),
    process.env.ACCEPTANCE_MODEL_ID ?? 'sophnet/DeepSeek-V4-Flash',
    { maxOutputTokens: task.format === 'pptx' ? 8192 : 4096 }
  );
  report.model = provider.model.name;
  const allocate = createServer();
  await new Promise<void>((done) => allocate.listen(0, '127.0.0.1', done));
  const port = (allocate.address() as { port: number }).port;
  await new Promise<void>((done) => allocate.close(() => done()));
  const origin = `http://127.0.0.1:${port}`;
  const key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `isolated_office_skill_real_${process.pid}`
      },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
      logging: { level: 'error' }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'isolated-office-skill',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated-office-skill', key }),
        historical: async () => null,
        close: async () => {},
        chooseProjectDirectory: async () => repository
      }
    }
  );
  const cookies = new Map<string, string>();
  const remember = (result: Response) => {
    for (const line of result.headers.getSetCookie()) {
      const pair = line.split(';', 1)[0] ?? '';
      const eq = pair.indexOf('=');
      if (eq > 0) cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
  };
  const headers = (): Record<string, string> => ({
    origin,
    ...(cookies.size > 0
      ? { cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') }
      : {})
  });
  const request = async (path: string, init: RequestInit): Promise<Response> => {
    let last: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await fetch(origin + path, init);
      } catch (error) {
        last = error;
        await new Promise((done) => setTimeout(done, 400));
      }
    }
    const cause =
      last instanceof Error && last.cause instanceof Error
        ? last.cause.message
        : last instanceof Error && last.cause
          ? String(last.cause)
          : '';
    throw new Error(
      `fetch_failed:${path}:${last instanceof Error ? last.message : String(last)}${cause ? `:${cause}` : ''}`
    );
  };
  const api = async (
    path: string,
    data?: object,
    status = 200
  ): Promise<Record<string, unknown>> => {
    const result = await request(path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: {
        ...headers(),
        ...(data === undefined ? {} : { 'content-type': 'application/json' })
      },
      ...(data === undefined ? {} : { body: JSON.stringify(data) })
    });
    remember(result);
    if (result.status !== status)
      throw new Error(`api_${result.status}:${path}:${await result.text()}`);
    const text = await result.text();
    return text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
  };
  const login = await request('/api/v1/auth/local-host', {
    method: 'POST',
    headers: {
      ...headers(),
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof(),
      'content-type': 'application/json'
    },
    body: '{}'
  });
  remember(login);
  if (login.status !== 200 && login.status !== 204)
    throw new Error(`login_${login.status}:${await login.text()}`);
  else await login.arrayBuffer();
  const supplied = await api(
    '/api/v1/model-providers?scope=own',
    {
      providerKey: 'isolated-office-skill',
      name: 'Office 技能评测',
      baseUrl: provider.baseUrl,
      apiKey: provider.apiKey
    },
    201
  );
  const providerId = (supplied.data as { id: string }).id;
  const model = (
    await api(
      '/api/v1/models?scope=own',
      {
        providerId,
        modelId: 'isolated-office-skill',
        upstreamModelId: 'isolated-office-skill',
        name: provider.model.name,
        protocol: 'openai.chat'
      },
      201
    )
  ).data as { id: string };
  await api(`/api/v1/models/update?scope=own&id=${model.id}`, {
    contextLength: provider.model.contextLength,
    maxOutputTokens: task.format === 'pptx' ? 8192 : 4096,
    protocolCapabilities: {
      'openai.chat': {
        parameterProfile: {
          revision: 'isolated-office-skill-v1',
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
      name: 'Office 技能评测',
      selectionToken: (directory.selection as { token: string }).token,
      commandKey: `isolated-office-skill-${taskId}`
    })
  ).project as { id: string };
  const preferences = await api('/api/v1/account/decision-preferences');
  await api('/api/v1/account/decision-preferences', {
    completion: 'automatic',
    recovery: 'automatic',
    revision: preferences.revision
  });
  const catalog = (await api('/api/v1/skill')).data as SkillRow[];
  const skill = catalog.find((row) => row.key === task.skill && row.latestRevisionId);
  if (!skill?.latestRevisionId) throw new Error(`skill_missing:${task.skill}`);
  report.skillRevisionId = skill.latestRevisionId;
  const draft = await api('/api/v1/session-drafts', {}, 201);
  const turn = await api(
    '/api/v1/session-inputs',
    {
      submissionToken: draft.submissionToken,
      projectId: project.id,
      kind: 'advance',
      modelId: model.id,
      text: task.prompt,
      skills: [{ skillId: skill.id, revisionId: skill.latestRevisionId }],
      executionOptions: { taskMode: 'execute', approvalMode: 'on_demand' }
    },
    202
  );
  const sessionId = String(turn.sessionId);
  report.sessionId = sessionId;
  const seenRuns = new Set<string>();
  const answeredQuestions = new Set<string>();
  let previewChoices = 0;
  const answeredDecisions = new Set<string>();
  const approvedCalls = new Set<string>();
  const deadline = Date.now() + task.minutes * 60_000;
  let settled = '';
  const pollErrors: string[] = [];
  while (Date.now() < deadline) {
    let session: SessionBody;
    try {
      session = (await api(`/api/v1/sessions/${sessionId}`)) as SessionBody;
    } catch (error) {
      pollErrors.push(error instanceof Error ? error.message : String(error));
      report.pollErrors = pollErrors.slice(-5);
      await new Promise((done) => setTimeout(done, 1000));
      continue;
    }
    const runId = session.session?.mainRunId ?? '';
    if (runId) seenRuns.add(runId);
    try {
      const questions =
        ((await api(`/api/v1/sessions/${sessionId}/questions?status=asked`)).questions as
          QuestionRow[] | undefined) ?? [];
      for (const question of questions) {
        if (answeredQuestions.has(question.questionId)) continue;
        previewChoices +=
          question.options?.filter(
            (option) => typeof option !== 'string' && option.imageAttachmentId
          ).length ?? 0;
        const option = question.options?.find((item) =>
          typeof item === 'string' ? item.trim() !== '' : item.id || item.label
        );
        await api(`/api/v1/sessions/${sessionId}/questions/${question.questionId}/answers`, {
          answer:
            typeof option === 'string'
              ? option
              : (option?.id ?? option?.label ?? '按消息给定结构继续')
        });
        answeredQuestions.add(question.questionId);
        (report.questionsAnswered as string[]).push(question.questionId);
      }
      const decisions = (
        ((await api(`/api/v1/sessions/${sessionId}/human-decisions`)).items as
          DecisionRow[] | undefined) ?? []
      ).filter((item) => item.status === 'pending' && item.choice === null && item.candidates[0]);
      for (const decision of decisions) {
        if (answeredDecisions.has(decision.id)) continue;
        await api(`/api/v1/sessions/${sessionId}/human-decisions/${decision.id}/answer`, {
          digest: decision.digest,
          choice: decision.candidates[0]
        });
        answeredDecisions.add(decision.id);
        (report.decisionsAnswered as string[]).push(decision.id);
      }
      if (runId) {
        const approvals = (
          ((await api(`/api/v1/runs/${runId}/approvals`)).approvals as ApprovalRow[] | undefined) ??
          []
        ).filter((row) => row.actionable && row.requestDigest);
        for (const approval of approvals) {
          if (approvedCalls.has(approval.callId)) continue;
          await api(`/api/v1/runs/${runId}/approvals/${encodeURIComponent(approval.callId)}`, {
            requestDigest: approval.requestDigest,
            decision: 'approved'
          });
          approvedCalls.add(approval.callId);
          (report.approvals as { callId: string; capabilityId: string }[]).push({
            callId: approval.callId,
            capabilityId: approval.capabilityId
          });
        }
        const run = (await api(`/api/v1/runs/${runId}`)) as RunBody;
        const status = run.run?.status ?? '';
        if (status === 'succeeded' || status === 'failed' || status === 'canceled') {
          settled = status;
          report.runStatus = status;
          report.failureDetail = run.run?.failure ?? null;
          break;
        }
      }
      await new Promise((done) => setTimeout(done, 1000));
    } catch (error) {
      pollErrors.push(error instanceof Error ? error.message : String(error));
      report.pollErrors = pollErrors.slice(-5);
      await new Promise((done) => setTimeout(done, 1000));
    }
  }
  if (!settled) throw new Error('run_timeout');
  report.realModel = provider.calls.length > 0;
  report.modelCalls = provider.calls.length;
  if (!report.realModel) throw new Error('model_not_called');
  const ledger = new SqliteRunLedgerPort(host.runtime.context.sqliteDatabase);
  const calls = (
    await Promise.all([...seenRuns].map((runId) => ledger.loadCorrelations(runId)))
  ).flat();
  const succeeded = (operation: string) =>
    calls.filter(
      (call) =>
        call.receipt?.outcome === 'succeeded' &&
        (call.providerOrTool === `office.${operation}` ||
          (call.providerOrTool === 'session.office' && operationOf(call.intent) === operation))
    );
  report.operations = {
    create: succeeded('create').length,
    startgeneration: succeeded('startgeneration').length,
    generatepage: succeeded('generatepage').length,
    compose: succeeded('compose').length,
    transact: succeeded('transact').length,
    inspect: succeeded('inspect').length,
    render: succeeded('render').length,
    listthemes: succeeded('listthemes').length,
    savetemplate: succeeded('savetemplate').length,
    export: succeeded('export').length
  };
  await writeFile(join(evidence, 'tool-calls.json'), JSON.stringify(calls, null, 2) + '\n');
  const exported = succeeded('export')[0];
  if (!exported) throw new Error('export_missing');
  const attachmentIds = new Set<string>();
  const visit = (value: unknown): void => {
    if (typeof value === 'string') {
      try {
        visit(JSON.parse(value));
      } catch {
        /* tool text */
      }
    } else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (key === 'attachmentId' && typeof child === 'string') attachmentIds.add(child);
        else visit(child);
      }
    }
  };
  visit(exported.receipt?.result);
  if (attachmentIds.size !== 1) throw new Error(`attachment_count:${attachmentIds.size}`);
  const attachmentId = [...attachmentIds][0]!;
  const download = await request(
    '/api/self/v1/agent-attachments/download?attachmentId=' + encodeURIComponent(attachmentId),
    { headers: headers() }
  );
  if (download.status !== 200) throw new Error(`download_${download.status}`);
  const anonymous = await fetch(
    origin +
      '/api/self/v1/agent-attachments/download?attachmentId=' +
      encodeURIComponent(attachmentId)
  );
  report.anonymousStatus = anonymous.status;
  if (anonymous.status !== 401) throw new Error(`anonymous_${anonymous.status}`);
  const bytes = Buffer.from(await download.arrayBuffer());
  await writeFile(join(evidence, `result.${task.format}`), bytes);
  report.structureFailures = checkFile(taskId, bytes);
  const sourceFile =
    taskId === 'weekly-template-pptx'
      ? 'weekly.pptx'
      : taskId === 'notice-docx'
        ? 'notice.docx'
        : taskId === 'finance-template-xlsx'
          ? 'summary.xlsx'
          : null;
  if (sourceFile) {
    const source = await readFile(
      new URL(
        `../../packages/plugins/src/builtin/office/kernel/templates/${sourceFile}`,
        import.meta.url
      )
    );
    const digests = (file: Uint8Array) =>
      Object.fromEntries(
        Object.entries(unzipSync(file)).map(([name, content]) => [
          name,
          createHash('sha256').update(content).digest('hex')
        ])
      );
    (report.structureFailures as string[]).push(
      ...templatePartFailures(digests(source), digests(bytes))
    );
  }
  if (settled !== 'succeeded') throw new Error(`run_${settled}`);
  if ((report.structureFailures as string[]).length > 0) throw new Error('structure_failed');
  const operations = report.operations as {
    create: number;
    startgeneration: number;
    generatepage: number;
    compose: number;
    transact: number;
    inspect: number;
    render: number;
  };
  if (operations.inspect < 1 || operations.render < 1) throw new Error('output_check_missing');
  if (taskId === 'quarterly-pptx') {
    if (operations.generatepage !== 10 || operations.compose !== 0) throw new Error('pptx_path');
    if (operations.render < 1) throw new Error('render_missing');
  }
  if (taskId === 'weekly-template-pptx') {
    if (
      operations.create < 1 ||
      operations.startgeneration < 1 ||
      operations.generatepage !== 6 ||
      operations.compose !== 0 ||
      operations.inspect < 1
    )
      throw new Error('template_pptx_path');
  }
  if (taskId === 'notice-docx') {
    if (
      operations.create < 1 ||
      operations.transact < 1 ||
      operations.inspect < 1 ||
      operations.generatepage !== 0 ||
      operations.compose !== 0
    )
      throw new Error('notice_docx_path');
  }
  if (taskId === 'theme-guide-path') {
    if (
      succeeded('listthemes').length < 1 ||
      succeeded('savetemplate').length < 1 ||
      operations.render < 2 ||
      answeredQuestions.size < 2 ||
      previewChoices < 2
    )
      throw new Error('theme_guide_path_incomplete');
    const rearranged = succeeded('transact').some((call) =>
      JSON.stringify(call.intent).includes('rearrangeTheme')
    );
    if (!rearranged) throw new Error('theme_guide_rearrangement_missing');
    const saved = await api('/api/v1/office/templates?kind=template');
    const rows = saved.templates as Array<{ name: string; origin: string }> | undefined;
    if (!rows?.some((row) => row.name === '季度经营复用模板' && row.origin === 'personal'))
      throw new Error('theme_guide_saved_template_missing');
  }
  report.passed = true;
} catch (error) {
  report.failure = error instanceof Error ? error.message : String(error);
  if (provider && provider.calls.length > 0) {
    report.realModel = true;
    report.modelCalls = provider.calls.length;
  }
  process.exitCode = 1;
} finally {
  await host?.close();
  await provider?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(
    JSON.stringify({
      evidence,
      taskId,
      passed: report.passed,
      cleaned: report.cleaned,
      realModel: report.realModel,
      failure: report.failure ?? null,
      structureFailures: report.structureFailures
    })
  );
}

function operationOf(intent: unknown): string | undefined {
  if (!intent || typeof intent !== 'object' || !('arguments' in intent)) return undefined;
  const args = intent.arguments;
  if (!args || typeof args !== 'object' || !('operation' in args)) return undefined;
  return typeof args.operation === 'string' ? args.operation : undefined;
}

function checkFile(id: string, bytes: Buffer): string[] {
  if (id === 'finance-template-xlsx') return checkXlsx(bytes, true);
  if (id === 'theme-guide-path') {
    const pages = slidePages(bytes);
    const failures = pptStructureFailures({ pages, plannedPages: 3 });
    ['季度回顾', '经营结果', '下季计划'].forEach((title, index) => {
      if (!`${pages[index]?.title}\n${pages[index]?.body}`.includes(title))
        failures.push(`第 ${index + 1} 页缺少标题 ${title}`);
    });
    const text = pages.map((page) => `${page.title}\n${page.body}`).join('\n');
    if (!text.includes('120') || !text.includes('45')) failures.push('换主题后经营数字丢失');
    return failures;
  }
  if (id === 'quarterly-pptx') return checkPptx(bytes);
  if (id === 'weekly-template-pptx') return checkWeeklyPptx(bytes);
  if (id === 'proposal-docx') return checkDocx(bytes);
  if (id === 'notice-docx') return checkNoticeDocx(bytes);
  return checkXlsx(bytes);
}

function slidePages(bytes: Buffer): { title: string; body: string; overflow: boolean }[] {
  const opened = openDocument(bytes, createNodeHost());
  return opened.model.slides.map((slide) => {
    const texts = slide.elements
      .map((element) => element.text.trim())
      .filter((text) => text !== '');
    const overflow = slide.elements.some((element) => {
      if (element.text.trim() === '') return false;
      const fit = textOccupancy(
        element,
        element.paragraphs.map((paragraph) => ({ text: paragraph.text }))
      );
      return fit.estimatedMaxLines > 0 && fit.estimatedLines > fit.estimatedMaxLines;
    });
    return {
      title: texts[0] ?? '',
      body: texts.slice(1).join('\n'),
      overflow
    };
  });
}

function checkPptx(bytes: Buffer): string[] {
  const pages = slidePages(bytes);
  const failures = pptStructureFailures({ pages, plannedPages: 10 });
  const titles = [
    '季度经营回顾',
    '收入与利润',
    '成本结构',
    '重点客户',
    '产品进展',
    '交付风险',
    '团队与产能',
    '下季目标',
    '需要的决定',
    '谢谢'
  ];
  let cursor = -1;
  titles.forEach((title, index) => {
    const found = pages.findIndex(
      (page, pageIndex) => pageIndex > cursor && `${page.title}\n${page.body}`.includes(title)
    );
    if (found < 0) failures.push(`第 ${index + 1} 页缺少标题 ${title}`);
    else cursor = found;
  });
  return failures;
}

function checkWeeklyPptx(bytes: Buffer): string[] {
  const pages = slidePages(bytes);
  const failures = pptStructureFailures({ pages, plannedPages: 6 });
  const titles = ['本周工作', '目录', '本周完成', '关键数字', '下周安排', '谢谢'];
  titles.forEach((title, index) => {
    if (pages[index]?.title !== title) failures.push(`第 ${index + 1} 页标题应为 ${title}`);
  });
  return failures;
}

function checkNoticeDocx(bytes: Buffer): string[] {
  const xml = strFromU8(unzipSync(bytes)['word/document.xml'] ?? new Uint8Array());
  const text = [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)]
    .map((item) => item[1] ?? '')
    .join('');
  const failures: string[] = [];
  const header = text.indexOf('办公室');
  const number = text.indexOf('办字〔2026〕1号', Math.max(header, 0));
  const title = text.indexOf('关于启用周报模板的通知', Math.max(number, 0));
  const audience = text.indexOf('各部门', Math.max(title, 0));
  const sign = text.indexOf('办公室', audience + 1);
  const date = text.indexOf('2026年10月30日', Math.max(sign, 0));
  if (header < 0 || number < header) failures.push('缺少发文机关或发文字号');
  if (title < number) failures.push('缺少标题');
  if (audience < title) failures.push('缺少主送机关');
  if (sign < audience) failures.push('缺少落款');
  if (date < sign) failures.push('缺少成文日期');
  return failures;
}

function checkDocx(bytes: Buffer): string[] {
  const xml = strFromU8(unzipSync(bytes)['word/document.xml'] ?? new Uint8Array());
  const blocks = [...xml.matchAll(/<w:p\b[\s\S]*?<\/w:p>/g)].map((match) => {
    const paragraph = match[0];
    const style = paragraph.match(/<w:pStyle\b[^>]*w:val="([^"]+)"/)?.[1] ?? 'Normal';
    const text = [...paragraph.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)]
      .map((item) => item[1])
      .join('');
    return { style, text };
  });
  return docxStructureFailures({
    blocks,
    plannedHeadings: ['产品方案', '背景', '方案', '结论']
  });
}

function checkXlsx(bytes: Buffer, template = false): string[] {
  const entries = unzipSync(bytes);
  const sheet = strFromU8(
    entries['xl/worksheets/sheet1.xml'] ??
      Object.entries(entries).find(([name]) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))?.[1] ??
      new Uint8Array()
  );
  const shared = [
    ...strFromU8(entries['xl/sharedStrings.xml'] ?? new Uint8Array()).matchAll(
      /<si\b[\s\S]*?<\/si>/g
    )
  ].map((item) =>
    [...item[0].matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((text) => text[1]).join('')
  );
  const cells = [...sheet.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)].map((match) => {
    const attrs = match[1] ?? '';
    const body = match[2] ?? '';
    const address = attrs.match(/\br="([A-Z]+)(\d+)"/);
    const column = columnIndex(address?.[1] ?? 'A');
    const row = Number(address?.[2] ?? 0);
    const type = attrs.match(/\bt="([^"]+)"/)?.[1] ?? 'n';
    const formula = body.match(/<f[^>]*>([^<]*)<\/f>/)?.[1] ?? '';
    const raw = body.match(/<v>([^<]*)<\/v>/)?.[1] ?? '';
    const inline = [...body.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)]
      .map((item) => item[1])
      .join('');
    const value = type === 's' ? (shared[Number(raw)] ?? '') : inline || raw;
    return {
      cell: `${address?.[1] ?? 'A'}${row}`,
      row,
      column,
      value,
      rawValue: type === 's' ? value : raw,
      type,
      formula
    };
  });
  const expected = template
    ? [
        { cell: 'D2', value: 20 },
        { cell: 'D3', value: 5 },
        { cell: 'B4', value: 165 },
        { cell: 'C4', value: 140 },
        { cell: 'D4', value: 25 }
      ]
    : [
        { cell: 'B4', value: 75 },
        { cell: 'B6', value: 67.5 }
      ];
  const calculated = calculateSheetCells(
    cells,
    expected.map((entry) => entry.cell)
  );
  const numberOf = (address: string): number | null => {
    const value = calculated.get(address)?.rawValue;
    if (value === undefined) return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  };
  return xlsxStructureFailures({
    formulas: expected.map(({ cell }) => ({
      cell,
      formula: cells.find((entry) => entry.cell === cell)?.formula ?? '',
      recalculated: numberOf(cell)
    })),
    expected,
    overwrittenFormulaCells: []
  });
}

function columnIndex(letters: string): number {
  return [...letters].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0);
}

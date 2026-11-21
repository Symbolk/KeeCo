import { z } from 'zod';
import { entityIdSchema } from '@keeco/contracts/interaction/identity';
import { officeActions } from '@keeco/shared/domain/officeActions';
import { localizedAssetField } from '@keeco/contracts';
import { i18n } from '@keeco/shared/i18n';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { authoringOperationLabel } from '@keeco/shared/authoringOperationLabel';
import { migrateToolDisplay, readSessionActivityText } from '@keeco/contracts';

import { localizedAsset, type AssetLocalization } from '@keeco/contracts';
import {
  projectFileActivity,
  sessionActivitySchema,
  externalAgentNames,
  type ExternalAgentProvider,
  type SessionActivity
} from '@keeco/contracts';
import { resourceVersionLabel } from '../../shared/domain/artifactPayload';
import type { SessionItemView } from './types';
/** Derive a user-facing call view from durable facts without changing their identities. */
export type CallStatus =
  | 'running'
  | 'succeeded'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'unknown'
  | 'waiting'
  | 'superseded';

export function hasPendingApproval(payload: unknown): boolean {
  const value = record(payload);
  return (
    record(value?.approval)?.status === 'pending' &&
    ![
      'succeeded',
      'completed',
      'ok',
      'failed',
      'error',
      'rejected',
      'refused',
      'superseded',
      'canceled',
      'cancelled'
    ].includes(String(value?.status).toLowerCase())
  );
}
type RecordValue = Record<string, unknown>;
export function record(value: unknown): RecordValue | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as RecordValue)
    : undefined;
}

export function externalActivityName(payload: unknown): string {
  const provider = record(record(payload)?.externalActivity)?.provider;
  return typeof provider === 'string' && Object.hasOwn(externalAgentNames, provider)
    ? externalAgentNames[provider as ExternalAgentProvider]
    : interfaceCopy('外部智能体');
}
export function decodeCallValue(value: unknown): unknown {
  for (let depth = 0; depth < 3 && typeof value === 'string'; depth++) {
    try {
      value = JSON.parse(value);
    } catch {
      break;
    }
  }
  return value;
}
const decode = decodeCallValue;

/** Normalize the two first-party Office transports without changing durable facts. */
export function officeCallReceipt(
  value: unknown
): { operation: string | undefined; parameters: RecordValue; output: unknown } | undefined {
  const payload = record(value);
  const tool = String(payload?.tool);
  const nativeOperation = /^office\.([a-z]+)$/.exec(tool)?.[1];
  if (
    !['session.office', 'plugin.keeco-office'].includes(tool) &&
    !(nativeOperation && Object.hasOwn(officeActions, nativeOperation))
  )
    return;
  const receipt = record(decode(payload?.receipt ?? payload?.detail));
  const rawParameters = record(decode(receipt?.parameters));
  const operation =
    nativeOperation ??
    (typeof rawParameters?.operation === 'string' ? rawParameters.operation : undefined);
  const decodedOutput = decode(receipt?.output);
  const rawOutput = record(decodedOutput);
  const output =
    rawOutput?.isError === true
      ? undefined
      : rawOutput && typeof rawOutput.isError === 'boolean' && Object.hasOwn(rawOutput, 'value')
        ? record(rawOutput.value)
        : decodedOutput;
  return {
    operation,
    parameters: { ...rawParameters, ...(operation ? { operation } : {}) },
    output
  };
}

/** Index page narration by its producing model call, only after a confirmed page save. */
export function savedPageMessages(items: readonly SessionItemView[]): Map<string, string> {
  const pages = new Map<string, string>();
  for (const item of items) {
    const payload = record(item.payload);
    if (item.kind !== 'call' || !payload?.sourceModelCallId || payload.status !== 'succeeded')
      continue;
    if (
      payload.tool !== 'office.generatepage' &&
      payload.tool !== 'session.office' &&
      payload.tool !== 'plugin.keeco-office'
    )
      continue;
    const receipt = officeCallReceipt(payload);
    if (receipt?.operation !== 'generatepage') continue;
    const metadata = record(record(receipt.output)?.metadata);
    const pageIndex = metadata?.generatedPage;
    const outline = record(metadata?.generation)?.pages;
    if (
      typeof pageIndex !== 'number' ||
      !Number.isSafeInteger(pageIndex) ||
      !Array.isArray(outline)
    )
      continue;
    const page = record(outline[pageIndex - 1]);
    if (page?.status !== 'completed' || typeof page.title !== 'string') continue;
    pages.set(
      JSON.stringify([payload.runId, payload.sourceModelCallId]),
      interfaceCopy('第 {{v0}} 页 · {{v1}}', { v0: pageIndex, v1: page.title })
    );
  }
  return pages;
}

/** Match only a committed mutation receipt, never a requested document id or prose. */
export function officeArtifactReceipt(
  item: SessionItemView
): { resourceId: string; versionRef: string; digest: string } | undefined {
  const payload = record(item.payload);
  if (
    item.kind !== 'call' ||
    !officeCallReceipt(payload) ||
    !['succeeded', 'completed', 'ok'].includes(String(payload?.status).toLowerCase())
  )
    return;
  const office = officeCallReceipt(payload)!;
  const parameters = office.parameters;
  if (
    ![
      'create',
      'transact',
      'compose',
      'confirm',
      'undo',
      'startgeneration',
      'generatepage',
      'updateoutline'
    ].includes(String(parameters?.operation))
  )
    return;
  const output = record(office.output);
  if (
    output?.changed === false ||
    typeof output?.documentId !== 'string' ||
    !Number.isSafeInteger(output.version) ||
    Number(output.version) < 1 ||
    typeof output.digest !== 'string'
  )
    return;
  const digest = output.digest.replace(/^sha256:/, '');
  if (!/^[a-f0-9]{64}$/.test(digest)) return;
  return {
    resourceId: `document:${output.documentId}`,
    versionRef: `v${output.version}`,
    digest: `sha256:${digest}`
  };
}
/** Resolve a pending edit's target only from confirmed Office receipts in this
 * session. Document locators remain internal; requested titles are not evidence
 * of an existing file's name. */
export function officeTargetName(
  item: SessionItemView,
  items: readonly SessionItemView[]
): string | undefined {
  const payload = record(item.payload);
  const office = officeCallReceipt(payload);
  if (!office) return;
  const parameters = office.parameters;
  const documentId = (record(decode(parameters.arguments)) ?? parameters).documentId;
  if (typeof documentId !== 'string') return;
  return officeDocumentName(documentId, item.sessionId, items);
}
export function officeFileName(output: RecordValue | undefined): string | undefined {
  if (typeof output?.sourceName === 'string' && output.sourceName) return output.sourceName;
  if (typeof output?.documentId === 'string' && typeof output.name === 'string') return output.name;
}

/** File name of an Office document from its confirmed receipts in this session. */
export function officeDocumentName(
  documentId: string,
  sessionId: string,
  items: readonly SessionItemView[]
): string | undefined {
  for (let index = items.length - 1; index >= 0; index--) {
    const candidate = items[index];
    if (!candidate || candidate.sessionId !== sessionId || candidate.kind !== 'call') continue;
    const facts = record(candidate.payload);
    if (
      !officeCallReceipt(facts) ||
      !['succeeded', 'completed', 'ok'].includes(String(facts?.status).toLowerCase())
    )
      continue;
    const output = record(officeCallReceipt(facts)?.output);
    const name = officeFileName(output);
    if (output?.documentId === documentId && name) return name;
  }
}
/** Context preparation has no tool dispatch. Keep its durable receipt while
 * excluding it from the user-facing tool execution history. */
export function callPresentationRole(value: unknown): 'call' | 'skill-context' | 'internal' {
  const payload = record(value);
  const receipt = record(decode(payload?.receipt ?? payload?.detail));
  if (
    ['graph.sealed', 'plugin.applied'].includes(String(payload?.lastEventType)) ||
    receipt?.adoption === 'execution_binding' ||
    // The plan card itself shows every plan update; the header shows the title.
    payload?.tool === 'agent.plan' ||
    // The final reply and task outcome represent this internal acknowledgement.
    // A failed finalization remains visible for diagnosis and recovery.
    (payload?.tool === 'agent.finish' && payload?.status === 'succeeded') ||
    payload?.tool === 'session.title'
  )
    return 'internal';
  if (payload?.lastEventType === 'skill.applied' || receipt?.adoption === 'prompt_context')
    return 'skill-context';
  return 'call';
}
// These are Office addressing fields, not document content. Preserve prose
// verbatim, including text that happens to discuss an ID or a checksum.
const officeAddressFields = new Set([
  'id',
  'documentId',
  'resourceId',
  'digest',
  'baseDigest',
  'proposalDigest',
  'contentDigest',
  'sha256',
  'versionRef',
  'sourceFileId',
  'fileId',
  'attachmentId',
  'blockId',
  'blockIds',
  'afterBlockId',
  'slideId',
  'sheetId',
  'elementId',
  'paragraphId',
  'afterSlideId',
  'sourceSlideId',
  'titleElementId',
  'bodyElementId',
  'clientRef',
  'proposalId',
  'reviewScopes',
  'reviewAnnotations',
  'tenantId',
  'cordisScope'
]);
function officeContent(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(officeContent);
  const fields = record(value);
  if (!fields) return value;
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([key]) => !officeAddressFields.has(key))
      .map(([key, entry]) => [key, officeContent(entry)])
  );
}
function officeCommands(value: unknown, language: string): unknown {
  const commands = decode(value);
  if (!Array.isArray(commands)) return value;
  const actions: Record<string, string> = {
    insertParagraph: interfaceCopy('插入段落', {}, language),
    insertTable: interfaceCopy('插入表格', {}, language),
    replaceAllText: interfaceCopy('替换文字', {}, language),
    setTextBody: interfaceCopy('设置正文', {}, language),
    patchSourceRange: interfaceCopy('修改选定文本', {}, language),
    replaceSourceText: interfaceCopy('替换源文本', {}, language),
    replaceText: interfaceCopy('替换文字', {}, language),
    replaceTextRange: interfaceCopy('替换选中文字', {}, language),
    setNotes: interfaceCopy('设置幻灯片备注', {}, language),
    insertSlide: interfaceCopy('新增幻灯片', {}, language),
    duplicateSlide: interfaceCopy('复制幻灯片', {}, language),
    moveSlide: interfaceCopy('移动幻灯片', {}, language),
    deleteSlide: interfaceCopy('删除幻灯片', {}, language),
    addSheet: interfaceCopy('新增工作表', {}, language),
    renameSheet: interfaceCopy('重命名工作表', {}, language),
    deleteSheet: interfaceCopy('删除工作表', {}, language),
    setTableCell: interfaceCopy('写入单元格', {}, language),
    setCellFormula: interfaceCopy('设置单元格公式', {}, language),
    setRangeValues: interfaceCopy('写入单元格区域', {}, language),
    setColumnWidth: interfaceCopy('设置列宽', {}, language),
    setRowHeight: interfaceCopy('设置行高', {}, language),
    mergeCells: interfaceCopy('合并单元格', {}, language),
    unmergeCells: interfaceCopy('取消合并单元格', {}, language),
    setAutoFilter: interfaceCopy('设置筛选', {}, language),
    freezePanes: interfaceCopy('冻结行列', {}, language)
  };
  const fields: Record<string, string> = {
    type: '操作',
    text: '正文',
    find: '查找文字',
    replacement: '替换为',
    expectedMatches: '预期匹配数量',
    expectedText: '原文',
    startCharacter: '起始字符位置',
    endCharacter: '结束字符位置',
    rows: '行数',
    columns: '列数',
    style: '样式',
    name: '名称',
    title: '标题',
    paragraphs: '段落',
    runs: '文字片段',
    bullets: '要点',
    stylePolicy: '样式处理',
    cell: '单元格',
    range: '单元格区域',
    value: '内容',
    values: '内容',
    number: '数值',
    formula: '公式',
    parseFormulas: '识别公式',
    column: '列',
    row: '行',
    width: '宽度',
    height: '高度',
    enabled: '启用',
    frozenRows: '冻结行数',
    frozenColumns: '冻结列数'
  };
  return commands.map((command) => {
    const visible = record(officeContent(command));
    return visible
      ? Object.fromEntries(
          Object.entries(visible).map(([key, entry]) => [
            fields[key] ?? key,
            key === 'type' && typeof entry === 'string' ? (actions[entry] ?? entry) : entry
          ])
        )
      : command;
  });
}
const names: Record<string, string> = {
  执行图已封存: '准备工作流',
  'model.generate': '生成回复',
  'agent.plan': '更新计划',
  'catalog.search': '查找能力',
  'tools.load': '查看可用能力',
  'capabilities.search': '查看可用能力',
  'agent.result': '读取完整结果',
  'memory.read': '读取记忆',
  'memory.write': '保存记忆',
  'text.normalize': '规范化文本',
  'session.meeting.read': '读取会议原文',
  'session.meeting.next': '等待新增转写',
  'session.meeting.update': '更新会议记录',
  'session.question': '询问用户',
  'session.delegate': '分派子任务',
  'session.delegations': '查看子任务进度',
  'session.resource.read': '读取资料',
  'session.resource.link': '添加参考资料',
  'session.surface.publish': '展示交互内容',
  'session.title': '更新会话标题',
  'knowledge.retrieve': '检索知识库',
  'skill.read': '阅读操作指南',
  'skills-admin.get_skill_revision': '读取技能版本',
  'web.search': '搜索网页',
  'web.fetch': '阅读网页',
  'files.scan': '查找文件',
  'files.read': '读取文件',
  'files.write': '编辑文件',
  'files.list': '浏览个人文件',
  'project.read': '查看项目信息',
  'project.search': '查找项目',
  'project.materials.list': '查看项目资料',
  'project.material.read': '读取项目资料',
  'project.files.list': '浏览项目文件',
  'project.files.read': '读取项目文件',
  'project.files.glob': '按模式查找项目文件',
  'project.files.search': '搜索项目内容',
  'project.files.write': '写入项目文件',
  'project.files.edit': '修改项目文件',
  'project.files.observe': '检查项目目录版本',
  'project.files.mkdir': '新建项目文件夹',
  'project.files.move': '移动项目文件',
  'project.files.copy': '复制项目文件',
  'project.files.remove': '删除项目文件',
  'project.files.remove_node': '删除项目文件与目录',
  'project.process.run': '运行项目命令',
  'project.process.review': '查看项目执行记录',
  'agenda.events.read': '读取日程',
  'agenda.events.create': '创建日程',
  'session.current': '查看当前会话',
  'session.search': '查找会话',
  'session.messages.read': '读取会话消息',
  'agent.finish': '提交任务结果',
  read_file: '读取文件',
  write_file: '编辑文件',
  apply_patch: '修改文件',
  exec_command: '运行命令',
  'shell.execute': '运行命令'
};
function readableToolName(name: string | undefined, language: string): string | undefined {
  if (name && names[name]) return interfaceCopy(names[name], {}, language);
  if (
    name === 'keeco-office' ||
    name === 'plugin.keeco-office' ||
    name === 'KeeCo-Office' ||
    name === 'KeeCo Office'
  )
    return 'KeeCo-Office';
  if (!name || /^(?:plugin\.|[\w-]+:)|^[a-z0-9]+(?:[._-][a-z0-9]+)+$/i.test(name)) return undefined;
  return name;
}
function fallbackToolLabel(tool: string | undefined, language: string): string {
  const memory = /^external\.(codex|claude-code)\.memory\.(read|write)$/.exec(tool ?? '');
  if (memory)
    return `${externalAgentNames[memory[1] as ExternalAgentProvider]} · ${interfaceCopy(memory[2] === 'read' ? '读取记忆' : '更新记忆', {}, language)}`;

  const external = /^external\.([\w-]+)\.(run|status)$/.exec(tool ?? '');
  if (external && Object.hasOwn(externalAgentNames, external[1]!)) {
    const name = externalAgentNames[external[1] as ExternalAgentProvider];
    return `${name} · ${external[2] === 'run' ? interfaceCopy('执行任务', {}, language) : interfaceCopy('查看连接状态', {}, language)}`;
  }
  // A recorded callable name is useful evidence even without display metadata.
  return tool?.trim()
    ? interfaceCopy('使用工具 · {{v0}}', { v0: tool.trim() }, language)
    : interfaceCopy('未识别的工具调用', {}, language);
}
// Localization follows semantic actions from the server, not provider function names.
const activityLabels: Record<SessionActivity['action'], [string, string]> = {
  generate: ['生成回复', 'model'],
  memoryRead: ['读取记忆', 'memory'],
  memoryWrite: ['保存记忆', 'memory'],
  normalize: ['规范化文本', 'tool'],
  ask: ['询问用户', 'question'],
  delegate: ['分派子任务', 'team'],
  delegations: ['查看子任务进度', 'team'],
  resourceRead: ['读取资料', 'read'],
  resourceLink: ['添加参考资料', 'read'],
  surface: ['展示交互内容', 'tool'],
  knowledge: ['检索知识库', 'search'],
  skillRead: ['阅读技能', 'read'],
  skillLoad: ['加载技能', 'read'],
  pluginLoad: ['加载工具', 'plugin'],
  search: ['搜索网页', 'search'],
  webRead: ['阅读网页', 'web'],
  fileFind: ['查找文件', 'search'],
  fileRead: ['读取文件', 'read'],
  fileWrite: ['修改文件', 'edit'],
  command: ['运行命令', 'command'],
  tool: ['使用工具', 'tool']
};
// Localize known authoring display metadata, including persisted older events.
// Protocol identities and raw receipts remain unchanged.
function toolProviderName(source: unknown, language: string, application = false): string {
  const display = { provider: localizedAssetField(source, 'provider', language).trim() };
  if (application || language.startsWith('en')) return display.provider;
  const providers: Record<string, string> = {
    'Agent Creator': interfaceCopy('创建智能体', {}, language),
    'Skill Creator': interfaceCopy('创建技能', {}, language),
    'Agent Optimizer': interfaceCopy('优化智能体', {}, language),
    'Skill Optimizer': interfaceCopy('优化技能', {}, language),
    'Automation Creator': interfaceCopy('创建定时任务', {}, language)
  };
  const provider =
    providers[display.provider] ??
    (display.provider === '数据' || display.provider === '数据插件'
      ? interfaceCopy('灵玑 • DataMind', {}, language)
      : display.provider);
  return provider;
}
function toolDisplayLabel(
  source: AssetLocalization & {
    provider: import('@keeco/contracts').AssetText;
    operation: import('@keeco/contracts').AssetText;
  },
  language: string,
  application = false
): string {
  const display = {
    ...source,
    provider: localizedAssetField(source, 'provider', language),
    operation: localizedAssetField(source, 'operation', language)
  };
  const localized = readableToolName(localizedAsset(source, language).name, language);
  if (application) return `${display.provider} · ${display.operation}`;
  if (localized) {
    const provider = toolProviderName(source, language);
    if (!provider || localized === provider || localized.startsWith(`${provider} · `))
      return localized;
    return `${provider} · ${localized}`;
  }
  if (language.startsWith('en')) return `${display.provider} · ${display.operation}`;
  if (Object.values(externalAgentNames).includes(display.provider))
    return `${display.provider} · ${display.operation}`;
  const provider = toolProviderName(source, language);
  if (
    [
      'Agent Creator',
      'Skill Creator',
      'Agent Optimizer',
      'Skill Optimizer',
      'Automation Creator'
    ].includes(display.provider)
  ) {
    return `${provider} · ${authoringOperationLabel(display.operation, language) ?? display.operation}`;
  }
  return provider ? `${provider} · ${display.operation}` : display.operation;
}
const officeRenderPreview = z.object({
  attachmentId: entityIdSchema,
  mediaType: z.enum(['image/svg+xml', 'image/png', 'image/jpeg', 'application/pdf']),
  sizeBytes: z.number().int().positive(),
  digest: z.string().regex(/^[a-f0-9]{64}$/)
});

const trialChecks = z
  .array(
    z.union([
      z.object({ header: z.string().min(1).max(240), matched: z.boolean() }),
      z.object({ rowCell: z.string().min(1).max(240), matched: z.boolean() })
    ])
  )
  .max(2);

// Messages returned by the trusted page host. Other output stays in the receipt details.
const trialPageMessages = [
  '该菜单在当前页不可见或不唯一，请先查看当前页面。',
  '外部链接不属于当前网站。',
  '当前菜单项不是站内链接或子菜单。',
  '未找到已编译的查询控件。',
  '查询框不可见或不唯一。',
  '当前查询表单内没有唯一的搜索按钮。',
  '已点击搜索，尚未观察到结果表刷新。请在原网页核对。'
];

function kleinTrialPresentation(
  output: unknown,
  language: string
): {
  label: string;
  summary?: string | undefined;
  tone?: 'error' | 'warning';
} {
  const result = record(output);
  const needsInput = interfaceCopy('需要输入或核实', {}, language);
  const observation = record(result?.observation);
  if (result?.status === 'needs_input') {
    const message = trialPageMessages.find((text) => text === observation?.message);
    return {
      label: needsInput,
      tone: 'warning',
      summary:
        result.reason === 'resource_busy'
          ? interfaceCopy('标签页正在被控制。交还后先核对原页，再继续试跑。', {}, language)
          : message && interfaceCopy(message, {}, language)
    };
  }
  const checks = trialChecks.safeParse(result?.checks);
  if (!checks.success || !observation || observation.status !== undefined)
    return { label: needsInput, tone: 'warning' };
  if (result?.status === 'observed' && !checks.data.length)
    return { label: interfaceCopy('已观察页面', {}, language) };
  const missing = checks.data.filter((test) => !test.matched);
  if (result?.status === 'passed' && checks.data.length && !missing.length)
    return { label: interfaceCopy('试跑通过', {}, language) };
  if (result?.status === 'failed' && missing.length)
    return {
      label: interfaceCopy('未满足预期', {}, language),
      tone: 'error',
      summary: missing
        .map((test) =>
          'header' in test
            ? interfaceCopy('未找到表头“{{v0}}”', { v0: test.header }, language)
            : interfaceCopy('未找到单元格“{{v0}}”', { v0: test.rowCell }, language)
        )
        .join(' · ')
    };
  return { label: needsInput, tone: 'warning' };
}

export function presentCall(value: unknown, language = i18n.language) {
  const payload = record(value) ?? {};
  const receiptValue = decode(payload.receipt ?? payload.detail);
  const receipt = record(receiptValue);
  const officeReceipt = officeCallReceipt(payload);
  const parameters = officeReceipt?.parameters ?? decode(receipt?.parameters);
  const envelope = record(parameters);
  const operation = typeof envelope?.operation === 'string' ? envelope.operation : undefined;
  const tool = typeof payload.tool === 'string' ? payload.tool : undefined;
  const title = typeof payload.title === 'string' ? payload.title : undefined;
  const identity =
    payload.kind === 'model' || receipt?.kind === 'model'
      ? 'model.generate'
      : (operation ?? tool ?? title ?? interfaceCopy('调用', {}, language));
  const humanTitle =
    title && /[\u3400-\u9fff]/u.test(title)
      ? (names[title] ?? title.trim().slice(0, 80))
      : undefined;
  const preparingPlugin = title?.startsWith('载入插件 ');
  const preparingSkill = title?.startsWith('载入技能 ');
  const parsedActivity = sessionActivitySchema.safeParse(readSessionActivityText(payload.activity));
  const parsedDisplay = sessionActivitySchema.shape.toolDisplay.safeParse(
    record(payload.toolDisplay)
      ? migrateToolDisplay(record(payload.toolDisplay)!)
      : payload.toolDisplay
  );
  const activity = parsedActivity.success ? parsedActivity.data : undefined;
  const toolDisplay =
    activity?.toolDisplay ?? (parsedDisplay.success ? parsedDisplay.data : undefined);
  const office = Boolean(officeReceipt);
  const officeLabel = office
    ? interfaceCopy(officeActions[operation ?? ''] ?? '处理文档', {}, language)
    : undefined;
  const fileActivity = projectFileActivity(identity);
  const skillRevisionRead = identity === 'skills-admin.get_skill_revision';
  const label =
    (identity === 'model.generate'
      ? names[identity]
        ? interfaceCopy(names[identity], {}, language)
        : undefined
      : undefined) ??
    officeLabel ??
    (fileActivity && !toolDisplay ? interfaceCopy(names[identity]!, {}, language) : undefined) ??
    (skillRevisionRead
      ? interfaceCopy('读取技能版本', {}, language)
      : activity
        ? activity.action === 'tool'
          ? toolDisplay
            ? toolDisplayLabel(toolDisplay, language, identity.startsWith('app.'))
            : ((names[identity] ? interfaceCopy(names[identity], {}, language) : undefined) ??
              readableToolName(localizedAssetField(activity, 'name', language), language) ??
              humanTitle ??
              fallbackToolLabel(tool, language))
          : interfaceCopy(activityLabels[activity.action][0], {}, language)
        : preparingPlugin
          ? interfaceCopy('准备可用工具', {}, language)
          : preparingSkill
            ? interfaceCopy('准备操作指南', {}, language)
            : toolDisplay
              ? toolDisplayLabel(toolDisplay, language, identity.startsWith('app.'))
              : ((names[identity] ? interfaceCopy(names[identity], {}, language) : undefined) ??
                humanTitle ??
                fallbackToolLabel(tool, language)));
  const semanticAction = fileActivity ?? activity?.action;
  const category = ['tools.load', 'capabilities.search'].includes(identity)
    ? 'discovery'
    : identity === 'model.generate'
      ? 'model'
      : skillRevisionRead
        ? 'read'
        : semanticAction
          ? activityLabels[semanticAction][1]
          : preparingPlugin
            ? 'plugin'
            : preparingSkill
              ? 'read'
              : identity === 'model.generate'
                ? 'model'
                : identity.startsWith('memory.')
                  ? 'memory'
                  : [
                        'web.search',
                        'knowledge.retrieve',
                        'files.scan',
                        'tools.load',
                        'capabilities.search'
                      ].includes(identity)
                    ? 'search'
                    : identity === 'web.fetch'
                      ? 'web'
                      : ['files.read', 'read_file', 'skill.read', 'session.resource.read'].includes(
                            identity
                          )
                        ? 'read'
                        : ['files.write', 'write_file', 'apply_patch'].includes(identity)
                          ? 'edit'
                          : [
                                'exec_command',
                                'shell.execute',
                                'project.shell.run',
                                'project.shell.wait',
                                'project.shell.stop'
                              ].includes(identity)
                            ? 'command'
                            : identity === 'session.question'
                              ? 'question'
                              : identity.startsWith('session.delegat')
                                ? 'team'
                                : 'tool';
  const raw = typeof payload.status === 'string' ? payload.status.toLowerCase() : '';
  const approval = record(payload.approval);
  const externalResult = payload.externalActivity ? record(payload.externalResult) : undefined;
  const exited =
    externalResult?.outcome === 'nonzero_exit' && Number.isSafeInteger(externalResult.exitCode);
  const decodedOutput = decode(receipt?.output);
  const nativeOutput = record(decodedOutput);
  // Earlier producer receipts kept the knowledge result but lost its outer failure flag.
  const producerValue = nativeOutput?.isError === false ? record(nativeOutput.value) : nativeOutput;
  const knowledge = identity === 'knowledge.brief' || identity === 'knowledge.video';
  const incompleteKnowledge = knowledge && producerValue?.status === 'incomplete';
  const status: CallStatus = exited
    ? 'completed'
    : raw === 'superseded'
      ? 'superseded'
      : ['succeeded', 'completed', 'ok'].includes(raw)
        ? incompleteKnowledge
          ? 'failed'
          : 'succeeded'
        : ['failed', 'error', 'rejected', 'refused'].includes(raw)
          ? 'failed'
          : ['canceled', 'cancelled'].includes(raw)
            ? 'cancelled'
            : raw === 'external-unknown'
              ? 'unknown'
              : approval?.status === 'pending' || raw === 'waiting_question'
                ? 'waiting'
                : ['running', 'intended', 'dispatched', 'pending'].includes(raw) ||
                    payload.lastEventType === 'call.started'
                  ? 'running'
                  : 'unknown';
  let input =
    operation && envelope && Object.hasOwn(envelope, 'arguments')
      ? decode(envelope.arguments)
      : parameters;
  let output = officeReceipt ? officeReceipt.output : decodedOutput;
  const nativeError =
    nativeOutput?.isError === true ? record(nativeOutput.error)?.message : undefined;
  const error = receipt?.error ?? nativeError ?? receipt?.reason;
  const errorInfo = record(record(nativeOutput?.error)?.info);
  const errorCode = errorInfo?.code;
  const toolUnavailable =
    identity !== 'model.generate' &&
    (errorCode === 'UNKNOWN_TOOL' ||
      error === 'native_tool_pin_required' ||
      (typeof error === 'string' && /^unknown tool "/.test(error)));
  if (!office && nativeOutput && typeof nativeOutput.isError === 'boolean') {
    output = nativeOutput.isError
      ? undefined
      : Object.hasOwn(nativeOutput, 'value')
        ? nativeOutput.value
        : nativeOutput.content;
  }
  let documentFacts: Record<string, string | number> | undefined;
  let documentText: string | undefined;
  let surfaceStreams: string[] | undefined;
  let surfaceActions: { label: string; ttlMs?: number }[] | undefined;
  if (identity === 'session.surface.publish') {
    const fields = record(input);
    const components = Array.isArray(fields?.components) ? fields.components : [];
    surfaceStreams = components.flatMap((component) => {
      const value = record(component);
      return value?.component === 'a2ui' && typeof value.jsonl === 'string' ? [value.jsonl] : [];
    });
    const remaining = components.filter((component) => record(component)?.component !== 'a2ui');
    const actions = Array.isArray(fields?.actions) ? fields.actions : [];
    const summary: Record<string, unknown> = {};
    if (remaining.length) summary['界面内容'] = remaining;
    surfaceActions = actions.flatMap((action) => {
      const value = record(action);
      return typeof value?.label === 'string'
        ? [
            {
              label: value.label,
              ...(typeof value.ttlMs === 'number' ? { ttlMs: value.ttlMs } : {})
            }
          ]
        : [];
    });
    input = Object.keys(summary).length ? summary : undefined;
    // The published surface is rendered in the timeline. Its locator and
    // concurrency revision are not another visible result.
    const result = record(output);
    if (result) {
      const contents = Object.fromEntries(
        Object.entries(result).filter(([key]) => !['surfaceId', 'dataRevision'].includes(key))
      );
      output = Object.keys(contents).length ? contents : undefined;
    }
  }
  const resourceCall = ['session.resource.read', 'session.resource.link'].includes(identity);
  if (resourceCall) {
    const args = record(input);
    const fields = record(output);
    // These tools return owner/ledger envelopes. Only their resource contents
    // and useful version/pagination facts belong in the conversation.
    const resourceInput: Record<string, unknown> = {};
    if (typeof args?.versionRef === 'string')
      resourceInput['版本'] = resourceVersionLabel(args.versionRef);
    if (typeof args?.offset === 'number') resourceInput['读取起点'] = args.offset;
    if (args?.relation === 'working_set')
      resourceInput['用途'] = interfaceCopy('参考资料', {}, language);
    if (args?.relation === 'artifact_delivery')
      resourceInput['用途'] = interfaceCopy('产物', {}, language);
    input = Object.keys(resourceInput).length ? resourceInput : undefined;
    if (identity === 'session.resource.read' && fields) {
      const contents: Record<string, unknown> = {};
      if (typeof fields.text === 'string') contents['内容'] = fields.text;
      for (const [key, label] of Object.entries({
        contentLength: interfaceCopy('文件大小（字节）', {}, language),
        offset: interfaceCopy('读取起点', {}, language),
        totalCharacters: interfaceCopy('总字符数', {}, language),
        nextOffset: interfaceCopy('后续读取起点', {}, language)
      })) {
        if (typeof fields[key] === 'number') contents[label] = fields[key];
      }
      if (fields.requiresDocumentTool === true)
        contents['阅读方式'] = interfaceCopy('使用文档工具读取', {}, language);
      output = Object.keys(contents).length ? contents : undefined;
    } else if (fields) {
      // The resource notice/artifact card already represents the actual link.
      output = undefined;
    }
  }
  if (identity === 'skill.read') {
    input = undefined;
    const fields = record(output);
    if (fields) {
      output =
        typeof fields.text === 'string'
          ? fields.text
          : Array.isArray(fields.skills)
            ? { 可用技能数量: fields.skills.length }
            : undefined;
    }
  }
  if (skillRevisionRead) {
    // Version locators and content hashes belong to the retained receipt.
    // Render only instruction text actually returned by this revision read.
    input = undefined;
    const revision = record(record(output)?.revision);
    const instruction = record(revision?.manifest)?.instructionTemplate;
    if (typeof instruction === 'string') {
      output = instruction;
    } else if (revision) {
      const facts: Record<string, unknown> = {};
      if (typeof revision.revisionNumber === 'number') facts['平台版本'] = revision.revisionNumber;
      if (typeof revision.revoked === 'boolean') facts['已撤销'] = revision.revoked;
      output = Object.keys(facts).length ? facts : undefined;
    }
  }
  if (office) {
    input = officeContent(input);
    const fields = record(input);
    const labels: Record<string, string> = {
      title: '文档名称',
      format: '格式',
      baseVersion: '基于版本',
      textSearch: '查找文字',
      commands: '修改内容'
    };
    if (fields)
      input = Object.fromEntries(
        Object.entries(fields).map(([key, value]) => [
          labels[key] ?? key,
          key === 'commands' ? officeCommands(value, language) : value
        ])
      );
  }
  const renderResult = operation === 'render' ? record(record(output)?.result) : undefined;
  const renderPreview =
    office && operation === 'render' && status === 'succeeded'
      ? officeRenderPreview.safeParse(record(output)?.preview ?? renderResult?.preview).data
      : undefined;
  if (office && record(output)) {
    const file = record(output)!;
    const details: Record<string, string | number> = {};
    const filename = officeFileName(file);
    if (filename) details['文件名'] = filename;
    if (typeof file.format === 'string') details['格式'] = file.format.toUpperCase();
    if (typeof file.version === 'number') details['版本'] = file.version;
    const metadata = record(file.metadata);
    let hasSlideText = false;
    if (typeof metadata?.text === 'string') documentText = metadata.text;
    else if (Array.isArray(metadata?.blocks)) {
      documentText = metadata.blocks
        .map((block) => record(block)?.text)
        .filter((text): text is string => typeof text === 'string')
        .join('\n');
    } else if (Array.isArray(metadata?.slides)) {
      const slides = metadata.slides
        .map((slide) => {
          const elements = record(slide)?.elements;
          return Array.isArray(elements)
            ? elements
                .map((element) => record(element)?.text)
                .filter((text): text is string => typeof text === 'string' && text.length > 0)
                .join('\n\n')
            : '';
        })
        .filter(Boolean);
      if (slides.length) {
        documentText = slides.join('\n\n────\n\n');
        hasSlideText = true;
      }
    }
    const statistics = record(metadata?.statistics);
    for (const [key, name] of Object.entries({
      tables: interfaceCopy('表格数', {}, language),
      characters: interfaceCopy('字符数', {}, language),
      paragraphs: interfaceCopy('段落数', {}, language)
    })) {
      if (typeof statistics?.[key] === 'number') details[name] = statistics[key];
    }
    // File facts and substantive contents are independent: a filename must
    // never suppress the body returned by inspect or another operation.
    if (Object.keys(details).length) {
      documentFacts = details;
    }
    // A published render occupies DSH's media seat. The retained SVG or byte
    // payload represents the same media and has no text-result presentation.
    const visible = renderPreview
      ? {}
      : Object.fromEntries(
          Object.entries(record(officeContent(file)) ?? {}).filter(
            ([key]) =>
              !['sourceName', 'format', 'version'].includes(key) &&
              !(key === 'name' && file.name === filename)
          )
        );
    if (record(visible.metadata)) {
      // Preserve separately returned body content alongside prose. The
      // remaining Office layout/style/editability metadata is diagnostic,
      // not another user-facing result card.
      const remaining = Object.fromEntries(
        Object.entries(record(visible.metadata) ?? {}).filter(
          ([key]) =>
            ['content', 'tables', 'sheets', 'worksheets', 'slides'].includes(key) &&
            !(key === 'slides' && hasSlideText)
        )
      );
      if (Object.keys(remaining).length) visible.metadata = remaining;
      else delete visible.metadata;
    }
    output = Object.keys(visible).length ? visible : undefined;
  }
  if (identity === 'model.generate') {
    // Model dispatch envelopes contain full tool schemas and provider wire
    // metadata, not user-authored tool arguments. Keep those in diagnostics.
    input =
      envelope && typeof envelope.round === 'number' ? { 生成轮次: envelope.round + 1 } : undefined;
    const response = record(output);
    output = response
      ? typeof response.text === 'string'
        ? response.text
        : typeof response.content === 'string'
          ? response.content
          : undefined
      : output;
  }
  const inputFields = record(input);
  const target =
    inputFields?.path ??
    inputFields?.filePath ??
    inputFields?.command ??
    inputFields?.script ??
    inputFields?.query;
  const resultFields = record(output);
  let fileSubject: string | undefined;
  let matchSummary: string | undefined;
  if (fileActivity) {
    const path = inputFields?.path ?? inputFields?.prefix ?? activity?.target;
    const scope = typeof path === 'string' ? path : '';
    const query = activity?.query ?? inputFields?.pattern ?? inputFields?.query;
    fileSubject =
      typeof query === 'string' ? [scope, `“${query}”`].filter(Boolean).join(' · ') : scope;
    if (!fileSubject && identity === 'project.files.list') fileSubject = '.';
    if (status === 'succeeded' || status === 'completed') {
      const range = record(resultFields?.lineRange);
      if (
        scope &&
        fileActivity === 'fileRead' &&
        typeof range?.start === 'number' &&
        Number.isSafeInteger(range.start) &&
        range.start >= 1 &&
        typeof range.end === 'number' &&
        Number.isSafeInteger(range.end) &&
        range.end >= range.start
      ) {
        fileSubject = scope + ':' + range.start + (range.end > range.start ? '–' + range.end : '');
      }
      const matches =
        identity === 'project.files.glob'
          ? resultFields?.paths
          : identity === 'project.files.search'
            ? resultFields?.hits
            : undefined;
      if (Array.isArray(matches)) {
        matchSummary =
          identity === 'project.files.glob'
            ? interfaceCopy('{{v0}} 个文件', { v0: matches.length }, language)
            : interfaceCopy('{{v0}} 个匹配{{v1}}', { v0: matches.length, v1: '' }, language);
        if (resultFields?.truncated === true)
          matchSummary += interfaceCopy('（已截断）', {}, language);
      }
    }
  }
  const planeWorkflow = identity === 'plane_workflow' && tool?.startsWith('plugin.native-');
  const planeSteps =
    planeWorkflow && status === 'succeeded'
      ? z
          .array(
            z.object({
              id: z.enum(['project', 'issue', 'cycle']),
              status: z.enum([
                'pending',
                'running',
                'completed',
                'completed_by_user',
                'waiting_user'
              ])
            })
          )
          .length(3)
          .safeParse(resultFields?.steps)
      : undefined;
  const planeSummary = planeSteps?.success
    ? planeSteps.data
        .filter((step) => step.status !== 'pending')
        .map((step) => {
          const name = interfaceCopy(
            { project: '项目', issue: '任务', cycle: '迭代' }[step.id],
            {},
            language
          );
          const state = interfaceCopy(
            {
              running: '执行中',
              completed: '已创建',
              completed_by_user: '已核实人工保存',
              waiting_user: '等待原网页接管',
              pending: '待处理'
            }[step.status],
            {},
            language
          );
          return name + ' · ' + state;
        })
        .join(' → ')
    : undefined;
  const kleinTrial =
    tool === 'klein.trial' && status === 'succeeded'
      ? kleinTrialPresentation(output, language)
      : undefined;
  const shortResult =
    typeof output === 'string'
      ? output
      : typeof resultFields?.text === 'string'
        ? resultFields.text
        : undefined;
  const summary =
    typeof target === 'string'
      ? target.replace(/\s+/g, ' ').slice(0, 110)
      : identity !== 'model.generate' && shortResult
        ? shortResult.replace(/\s+/g, ' ').slice(0, 110)
        : undefined;
  return {
    role: callPresentationRole(payload),
    label: planeWorkflow ? 'Plane' : label,
    provider:
      toolDisplay && identity !== 'model.generate'
        ? toolProviderName(toolDisplay, language, identity.startsWith('app.'))
        : undefined,
    category,
    officeOperation: office ? operation : undefined,
    workflowProgress: planeSummary,
    dedicatedToolRow:
      !!planeWorkflow || office || tool === 'klein.trial' || (category === 'tool' && !!toolDisplay),
    renderPreview,
    activity,
    subject: planeWorkflow
      ? undefined
      : fileActivity
        ? fileSubject
        : office
          ? (documentFacts?.['文件名'] as string | undefined)
          : activity
            ? [
                [
                  label,
                  toolDisplay ? localizedAsset(toolDisplay, language).name : '',
                  toolDisplay ? localizedAssetField(toolDisplay, 'operation', language) : ''
                ].includes(
                  readableToolName(localizedAssetField(activity, 'name', language), language) ?? ''
                )
                  ? undefined
                  : readableToolName(localizedAssetField(activity, 'name', language), language),
                resourceCall ||
                identity === 'skill.read' ||
                skillRevisionRead ||
                (activity.result && activity.action === 'normalize')
                  ? undefined
                  : activity.target,
                // Search text is an argument, never the catalog name of a tool.
                activity.query ? `“${activity.query}”` : undefined
              ]
                .filter(Boolean)
                .join(' · ')
            : typeof target === 'string'
              ? summary
              : undefined,
    resultSummary:
      planeSummary ||
      (kleinTrial ? kleinTrial.summary : fileActivity ? matchSummary : activity?.result),
    resultTone: kleinTrial?.tone,
    summary,
    identity,
    status,
    statusLabel:
      planeSummary && resultFields?.status === 'waiting_user'
        ? interfaceCopy('等待原网页接管', {}, language)
        : exited
          ? interfaceCopy(
              '命令结束 · 退出码 {{code}}',
              { code: String(externalResult?.exitCode) },
              language
            )
          : kleinTrial
            ? kleinTrial.label
            : externalResult?.outcome === 'declined'
              ? interfaceCopy('未获准执行', {}, language)
              : {
                  running: interfaceCopy('执行中', {}, language),
                  completed: interfaceCopy('已结束', {}, language),
                  succeeded: interfaceCopy('已完成', {}, language),
                  failed: interfaceCopy('执行失败', {}, language),
                  cancelled: interfaceCopy('已取消', {}, language),
                  unknown: interfaceCopy('结果待核对', {}, language),
                  waiting: interfaceCopy('等待回应', {}, language),
                  superseded: interfaceCopy('已由新输入接续', {}, language)
                }[status],
    input,
    inputPresentation: office ? officeInputPresentation(input, language) : input,
    output,
    documentFacts,
    documentText,
    surfaceStreams,
    surfaceActions,
    hasOutput: output !== null && output !== undefined,
    // Translate known refusals; keep the raw receipt for diagnostics and do
    // not infer a failure from the requested tool name or its arguments.
    failureCode: typeof errorCode === 'string' ? errorCode : undefined,
    // The verified producer writes a public reason on line one. The remaining
    // lines may contain partial download links and guidance for the model.
    publicFailure:
      knowledge && errorInfo?.name === 'ReportedToolFailure' && typeof nativeError === 'string'
        ? nativeError.split('\n', 1)[0]
        : undefined,
    error: toolUnavailable
      ? interfaceCopy('本次调用未匹配到可执行工具，未执行该操作。', {}, language)
      : office && receipt?.error === 'invalid_request'
        ? interfaceCopy('文档调用参数不符合工具要求。', {}, language)
        : error,
    truncated: receipt?.truncated === true,
    technical: receiptValue
  };
}
export function formatCallValue(value: unknown): string {
  if (typeof value === 'string') return value;
  return JSON.stringify(value, null, 2) ?? '';
}

/** Group independent siblings only across overlapping spans. Prefer child call evidence
 * to delegation lifetimes, which also include time spent waiting for dispatch. */
export function delegationGroups(
  items: readonly { itemId: string; parentItemId: string | null; payload: unknown }[]
) {
  type Branch = {
    id: string;
    delegationId: string;
    waits: readonly unknown[];
    start: number;
    end: number;
  };
  const observed = new Map<string, { start: number; end: number }>();
  for (const item of items) {
    const p = record(item.payload);
    if (typeof p?.runId !== 'string' || typeof p.callId !== 'string') continue;
    const start = Date.parse(String(p.timelineAt));
    if (!Number.isFinite(start)) continue;
    const settled = Date.parse(String(p.settledAt));
    const end = Number.isFinite(settled) ? settled : start;
    const previous = observed.get(p.runId);
    observed.set(
      p.runId,
      previous
        ? { start: Math.min(previous.start, start), end: Math.max(previous.end, end) }
        : { start, end }
    );
  }
  const parents = new Map<string, Branch[]>();
  for (const item of items) {
    const p = record(item.payload);
    if (
      typeof p?.delegationId !== 'string' ||
      !(p.parentRunId || item.parentItemId || p.sourceInputSeq != null)
    )
      continue;
    const key = JSON.stringify([p.parentRunId, item.parentItemId, p.sourceInputSeq]);
    const waits = p.waitFor ?? record(decode(p.detail))?.waitFor;
    const execution = typeof p.childRunId === 'string' ? observed.get(p.childRunId) : undefined;
    const start = execution?.start ?? Date.parse(String(p.createdAt));
    const ended = ['settled', 'failed', 'canceled', 'succeeded'].includes(
      String(p.delegationState ?? p.status)
    );
    const branch = {
      id: item.itemId,
      delegationId: p.delegationId,
      waits: Array.isArray(waits) ? waits : [],
      start,
      end: ended ? (execution?.end ?? Date.parse(String(p.updatedAt))) : Infinity
    };
    const list = parents.get(key);
    if (list) list.push(branch);
    else parents.set(key, [branch]);
  }
  const groups = new Map<string, string>();
  for (const siblings of parents.values()) {
    const cohorts: Branch[][] = [];
    for (const branch of siblings.sort((a, b) => a.start - b.start)) {
      const group = cohorts.find((list) =>
        list.every(
          (peer) =>
            !peer.waits.includes(branch.delegationId) &&
            !branch.waits.includes(peer.delegationId) &&
            ((!Number.isFinite(branch.start) &&
              !Number.isFinite(peer.start) &&
              branch.end === Infinity &&
              peer.end === Infinity) ||
              (peer.start < branch.end && branch.start < peer.end))
        )
      );
      if (group) group.push(branch);
      else cohorts.push([branch]);
    }
    for (const group of cohorts)
      if (group.length > 1) for (const branch of group) groups.set(branch.id, group[0]!.id);
  }
  return groups;
}

export function parallelDelegations(items: Parameters<typeof delegationGroups>[0]): Set<string> {
  return new Set(delegationGroups(items).keys());
}

export function callFamily<T extends { itemId: string; parentItemId: string | null }>(
  roots: readonly T[],
  all: readonly T[]
): T[] {
  const included = new Set(roots.map((item) => item.itemId));
  for (;;) {
    const size = included.size;
    for (const item of all) {
      if (item.parentItemId && included.has(item.parentItemId)) included.add(item.itemId);
    }
    if (size === included.size) break;
  }
  return all.filter((item) => included.has(item.itemId));
}

/** Only keys introduced by the Office presentation adapter are translated. Content stays verbatim. */
function officeInputPresentation(input: unknown, language: string): unknown {
  const fields = record(input);
  if (!fields) return input;
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      interfaceCopy(key, {}, language),
      key === '修改内容' && Array.isArray(value)
        ? value.map((command) => {
            const fields = record(command);
            return fields
              ? Object.fromEntries(
                  Object.entries(fields).map(([label, content]) => [
                    interfaceCopy(label, {}, language),
                    content
                  ])
                )
              : command;
          })
        : value
    ])
  );
}

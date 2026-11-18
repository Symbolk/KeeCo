import { z } from 'zod';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { externalAgentNames, type ExternalAgentProvider } from '@keeco/contracts';
/** Pending tool approvals described in the user's terms: what changes, where, and why it asks. */
import type { SessionItemView } from '../session/types';
import {
  decodeCallValue,
  hasPendingApproval,
  officeCallReceipt,
  officeTargetName,
  presentCall,
  record
} from '../session/callPresentation';

export type ApprovalMode = 'always_ask' | 'on_demand' | 'full_access';

export const approvalModeLabels: Record<ApprovalMode, string> = {
  always_ask: '请求批准',
  on_demand: '帮我批准',
  full_access: '完全访问权限'
};

export interface ApprovalRequest {
  itemId: string;
  runId: string;
  callId: string;
  requestDigest: string;
  action: string;
  unavailable?: boolean;
  executor?: string;
  target?: string;
  category: string;
  mode?: ApprovalMode;
  reason: string;
  changes: string[];
  fileChange?: { before: string | null; after: string };
  fileContent?: string;
  contentLabel?: string;
  /** Changes beyond the ones listed. */
  more: number;
}

const MAX_CHANGES = 4;

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join('；');
  const fields = record(value);
  return fields ? Object.values(fields).map(textOf).filter(Boolean).join(' ') : '';
}

const CONTENT_FIELDS = [
  '正文',
  '内容',
  '标题',
  '名称',
  '要点',
  '段落',
  '公式',
  '单元格',
  '单元格区域'
];

/** One readable line per Office command, from the labels presentCall already translated. */
function officeChanges(input: unknown, formatInTitle = false): string[] {
  const fields = record(input);
  if (!fields) return [];
  const commands = fields['修改内容'];
  if (Array.isArray(commands))
    return commands.map((command) => {
      const entry = record(command);
      if (!entry) return interfaceCopy('修改内容');
      const action = typeof entry['操作'] === 'string' ? entry['操作'] : interfaceCopy('修改内容');
      const find = entry['查找文字'] ?? entry['原文'];
      const replacement = entry['替换为'];
      if (typeof find === 'string' && typeof replacement === 'string')
        return `${action}：“${clip(find, 28)}” → “${clip(replacement, 28)}”`;
      const content = CONTENT_FIELDS.map((key) => textOf(entry[key])).find(Boolean);
      return content ? `${action}：${clip(content, 60)}` : action;
    });
  const lines: string[] = [];
  if (typeof fields['文档名称'] === 'string')
    lines.push(interfaceCopy('文档名称：{{v0}}', { v0: fields['文档名称'] }));
  if (!formatInTitle && typeof fields['格式'] === 'string')
    lines.push(interfaceCopy('格式：{{v0}}', { v0: fields['格式'].toUpperCase() }));
  if (typeof fields['查找文字'] === 'string')
    lines.push(interfaceCopy('查找文字：{{v0}}', { v0: clip(fields['查找文字'], 60) }));
  return lines;
}

const FIELD_LABELS: Record<string, string> = {
  path: '文件',
  filePath: '文件',
  url: '网址',
  query: '搜索',
  request: '任务内容',
  command: '命令',
  cmd: '命令',
  cwd: '目录',
  content: '内容',
  text: '内容',
  message: '内容',
  expectedVersion: '文件版本',
  oldString: '查找文字',
  newString: '替换为',
  replaceAll: '替换全部匹配内容'
};

function toolChanges(input: unknown): string[] {
  const fields = record(input);
  if (!fields) {
    const text = textOf(input);
    return text ? [clip(text, 120)] : [];
  }
  return Object.entries(fields).flatMap(([key, value]) => {
    const text = typeof value === 'object' && value !== null ? '' : textOf(value);
    return text && Object.hasOwn(FIELD_LABELS, key)
      ? [`${interfaceCopy(FIELD_LABELS[key]!)}：${clip(text, 120)}`]
      : [];
  });
}

/** Only use a successful receipt from this session as evidence of a task or agent name. */
function automationOutput(item: SessionItemView, sessionId: string, tool: string) {
  const payload = record(item.payload);
  if (
    item.kind !== 'call' ||
    item.sessionId !== sessionId ||
    payload?.tool !== tool ||
    !['succeeded', 'completed', 'ok'].includes(String(payload.status).toLowerCase())
  )
    return undefined;
  const receipt = record(decodeCallValue(payload.receipt ?? payload.detail));
  const output = record(decodeCallValue(receipt?.output));
  if (output?.isError === true) return undefined;
  return output && typeof output.isError === 'boolean' && Object.hasOwn(output, 'value')
    ? record(decodeCallValue(output.value))
    : output;
}

const createdTaskReceipt = z.object({
  saved: z.literal(true),
  task: z.object({ id: z.uuidv7().regex(/^[0-9a-f-]+$/) })
});

export function createdAutomationTaskId(items: readonly SessionItemView[], sessionId: string) {
  for (const item of [...items].reverse()) {
    const output = automationOutput(item, sessionId, 'automation.create');
    const receipt = createdTaskReceipt.safeParse(output);
    if (receipt.success) return receipt.data.task.id;
  }
  return undefined;
}

function automationTaskName(
  item: SessionItemView,
  items: readonly SessionItemView[],
  input: Record<string, unknown>
) {
  if (typeof input.taskId !== 'string' || typeof input.expectedDefinitionDigest !== 'string')
    return undefined;
  for (const previous of [...items].reverse()) {
    for (const tool of [
      'automation.get',
      'automation.list',
      'automation.create',
      'automation.update',
      'automation.pause',
      'automation.resume'
    ]) {
      const output = automationOutput(previous, item.sessionId, tool);
      const candidates = [output?.task, ...(Array.isArray(output?.tasks) ? output.tasks : [])];
      for (const candidate of candidates) {
        const task = record(candidate);
        if (
          task?.id === input.taskId &&
          task.definitionDigest === input.expectedDefinitionDigest &&
          typeof task.name === 'string' &&
          task.name.trim()
        )
          return task.name;
      }
    }
  }
  return undefined;
}

function automationAgent(
  item: SessionItemView,
  items: readonly SessionItemView[],
  agentId: unknown
) {
  if (typeof agentId !== 'string') return undefined;
  for (const previous of [...items].reverse()) {
    const output = automationOutput(previous, item.sessionId, 'automation.catalog');
    if (!Array.isArray(output?.agents)) continue;
    const agent = output.agents.map(record).find((value) => value?.agentId === agentId);
    if (typeof agent?.name === 'string' && agent.name.trim())
      return interfaceCopy('执行智能体：{{v0}}', { v0: agent.name });
  }
  return interfaceCopy('执行智能体名称无法确认，智能体 ID：{{v0}}', { v0: agentId });
}

function automationResources(
  item: SessionItemView,
  items: readonly SessionItemView[],
  value: unknown
): string[] {
  if (!Array.isArray(value)) return [];
  const catalog = [...items]
    .reverse()
    .map((previous) => automationOutput(previous, item.sessionId, 'automation.catalog'))
    .find((output) => Array.isArray(output?.resources));
  return value.map((entry) => {
    const ref = record(entry);
    const choice =
      Array.isArray(catalog?.resources) &&
      catalog.resources.map(record).find((row) => {
        const candidate = record(row?.ref);
        return candidate && ref && candidate.id === ref.id && candidate.provider === ref.provider;
      });
    return interfaceCopy('插件方案：{{v0}}', {
      v0: choice && typeof choice.name === 'string' ? choice.name : exactValue(entry)
    });
  });
}

function exactValue(value: unknown): string {
  return typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value));
}

/** Show every supplied schedule field, including future fields the client does not yet know. */
function automationSchedule(value: unknown): string[] {
  const schedule = record(value);
  if (!schedule) return [interfaceCopy('计划：{{v0}}', { v0: exactValue(value) })];
  const labels: Record<string, string> = {
    kind: '频率',
    weekdays: '星期',
    time: '时间',
    timezone: '时区',
    dayOfMonth: '每月日期',
    runAt: '执行时间',
    source: '变更来源',
    resource: '监测资源',
    initialCursor: '起始位置'
  };
  const kinds: Record<string, string> = {
    once: '一次性',
    daily: '每天',
    weekly: '每周',
    monthly: '每月',
    change: '变更触发'
  };
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  return Object.entries(schedule).map(([key, field]) => {
    const display =
      key === 'kind' && typeof field === 'string'
        ? (kinds[field] ?? field)
        : key === 'weekdays' && Array.isArray(field)
          ? field
              .map((day) =>
                Number.isInteger(day) && weekdays[day as number]
                  ? `周${weekdays[day as number]}`
                  : exactValue(day)
              )
              .join('、')
          : exactValue(field);
    return `${labels[key] ? interfaceCopy(labels[key]) : key}：${display}`;
  });
}

function automationChanges(
  changes: unknown,
  item: SessionItemView,
  items: readonly SessionItemView[]
): string[] {
  const fields = record(changes);
  if (!fields) return [interfaceCopy('修改内容无法读取：{{v0}}', { v0: exactValue(changes) })];
  return Object.entries(fields).flatMap(([key, value]) => {
    if (key === 'resources') return automationResources(item, items, value);
    if (key === 'schedule') return automationSchedule(value);
    if (key === 'agentId')
      return [automationAgent(item, items, value) ?? `agentId：${exactValue(value)}`];
    const labels: Record<string, string> = { name: '新名称', prompt: '任务内容' };
    return [`${labels[key] ? interfaceCopy(labels[key]) : key}：${exactValue(value)}`];
  });
}

function reasonOf(
  mode: ApprovalMode | undefined,
  office: boolean,
  operation: string,
  target: string | undefined
): string {
  const document = target ? `「${target}」` : interfaceCopy('这份文档');
  // The title and listed changes already say what will happen; only add effects they can't show.
  const effect =
    office && operation === 'confirm'
      ? interfaceCopy('确认后，修改提案会写入{{v0}}', { v0: document })
      : '';
  const asked =
    mode === 'always_ask' ? interfaceCopy('你选择了「请求批准」，此类操作会先征得你的同意。') : '';
  return effect ? `${interfaceCopy('{{v0}}。', { v0: effect })}${asked}` : asked;
}

export function describeApproval(
  item: SessionItemView,
  items: readonly SessionItemView[]
): ApprovalRequest | null {
  const request = describeApprovalDetails(item, items);
  const approval = record(record(item.payload)?.approval);
  if (!request) return null;
  const payload = record(item.payload);
  const receipt = record(decodeCallValue(payload?.receipt ?? payload?.detail));
  const parameters = decodeCallValue(receipt?.parameters);
  const name = record(payload?.agentProfile)?.name;
  return {
    ...request,
    ...(typeof name === 'string' ? { executor: name } : {}),
    ...(!record(parameters) ? { unavailable: true } : {}),
    ...(approval?.reason === 'mandatory-confirmation'
      ? {
          reason: `${interfaceCopy('此操作要求逐次确认，长期授权和完全访问均不能免除。')}${request.reason}`
        }
      : {})
  };
}

function describeApprovalDetails(
  item: SessionItemView,
  items: readonly SessionItemView[],
  requirePending = true
): ApprovalRequest | null {
  const payload = record(item.payload);
  const approval = record(payload?.approval);
  if (
    (requirePending && !hasPendingApproval(item.payload)) ||
    typeof payload?.runId !== 'string' ||
    typeof payload.callId !== 'string' ||
    typeof approval?.requestDigest !== 'string'
  )
    return null;
  const view = presentCall(item.payload);
  const file = record(view.input);
  const mode =
    typeof approval.mode === 'string' && approval.mode in approvalModeLabels
      ? (approval.mode as ApprovalMode)
      : undefined;
  if (view.identity === 'project.shell.run' && typeof file?.script === 'string') {
    const cwd = typeof file.cwd === 'string' ? file.cwd : interfaceCopy('项目根目录');
    const hosts = Array.isArray(file.httpsHosts)
      ? file.httpsHosts.join(', ')
      : interfaceCopy('离线');
    return {
      itemId: item.itemId,
      runId: payload.runId,
      callId: typeof approval.callId === 'string' ? approval.callId : payload.callId,
      requestDigest: approval.requestDigest,
      action: view.label,
      target: cwd,
      category: 'command',
      ...(mode ? { mode } : {}),
      reason: interfaceCopy('项目文件操作会读写此文件夹。'),
      changes: [
        interfaceCopy('项目') + ' · ' + String(file.projectId),
        interfaceCopy('网络') + ' · ' + hosts
      ],
      more: 0,
      fileContent: file.script,
      contentLabel: interfaceCopy('脚本')
    };
  }
  const memory = /^external\.(codex|claude-code)\.memory\.(read|write)$/.exec(String(payload.tool));
  if (
    memory &&
    typeof file?.scope === 'string' &&
    (memory[2] === 'read'
      ? typeof file.content === 'string'
      : typeof file.before === 'string' && typeof file.after === 'string')
  ) {
    const reading = memory[2] === 'read';
    return {
      itemId: item.itemId,
      runId: payload.runId,
      callId: typeof approval.callId === 'string' ? approval.callId : payload.callId,
      requestDigest: approval.requestDigest,
      action: `${externalAgentNames[memory[1] as ExternalAgentProvider]} · ${interfaceCopy(reading ? '读取记忆' : '更新记忆')}`,
      target: file.scope,
      category: reading ? 'read' : 'edit',
      reason: interfaceCopy(
        reading
          ? '将所示记忆提供给当前智能体任务，内容可能发送到它使用的模型服务。仅供当前任务使用该版本。'
          : '仅保存下面这一次改动，后续获准的智能体可读取。记忆发生变化时，本次写入将被拒绝。'
      ),
      changes: [],
      more: 0,
      ...(reading
        ? { fileContent: file.content as string, contentLabel: interfaceCopy('共享记忆') }
        : { fileChange: { before: file.before as string, after: file.after as string } })
    };
  }
  const external =
    /^external\.(codex|zcode|workbuddy|deepseek-harness|hermes-agent|openclaw)\.file\.(write|edit)$/.exec(
      String(payload.tool)
    );
  if (
    external &&
    typeof file?.path === 'string' &&
    (file.before === null || typeof file.before === 'string') &&
    typeof file.after === 'string'
  ) {
    return {
      itemId: item.itemId,
      runId: payload.runId,
      callId: typeof approval.callId === 'string' ? approval.callId : payload.callId,
      requestDigest: approval.requestDigest,
      action: `${externalAgentNames[external[1] as ExternalAgentProvider]} · ${file.before === null ? interfaceCopy('创建文件') : interfaceCopy('修改文件')}`,
      target: file.path,
      category: 'edit',
      reason: interfaceCopy(
        '仅允许下面这一次修改，范围限于当前会话任务目录。批准前内容发生变化时，本次修改将被拒绝。'
      ),
      changes: [],
      fileChange: { before: file.before, after: file.after },
      more: 0
    };
  }
  if (
    payload.tool === 'project.files.write' &&
    typeof file?.path === 'string' &&
    typeof file.content === 'string' &&
    typeof file.expectedVersion === 'number'
  ) {
    return {
      itemId: item.itemId,
      runId: payload.runId,
      callId: typeof approval.callId === 'string' ? approval.callId : payload.callId,
      requestDigest: approval.requestDigest,
      action: view.label,
      target: file.path,
      category: 'edit',
      ...(mode ? { mode } : {}),
      reason: reasonOf(mode, false, view.identity, file.path),
      changes: [
        file.expectedVersion === 0 ? interfaceCopy('新建文件') : interfaceCopy('替换文件内容'),
        interfaceCopy('文件版本发生变化时，本次写入将被拒绝。')
      ],
      fileContent: file.content,
      more: 0
    };
  }
  if (payload.tool === 'report.html') {
    const report = record(view.input);
    return {
      itemId: item.itemId,
      runId: payload.runId,
      callId: typeof approval.callId === 'string' ? approval.callId : payload.callId,
      requestDigest: approval.requestDigest,
      action: interfaceCopy('保存研究报告'),
      target: textOf(report?.title) || interfaceCopy('HTML 报告'),
      category: 'tool',
      reason: interfaceCopy(
        '批准后将在你的账号下保存一份新的 HTML 报告，并在本会话提供预览和下载链接。'
      ),
      changes: [
        report?.date ? interfaceCopy('报告日期：{{v0}}', { v0: textOf(report.date) }) : '',
        report?.scope
          ? interfaceCopy('研究范围：{{v0}}', { v0: clip(textOf(report.scope), 160) })
          : '',
        report?.summary
          ? interfaceCopy('摘要：{{v0}}', { v0: clip(textOf(report.summary), 200) })
          : ''
      ].filter(Boolean),
      more: 0
    };
  }
  if (
    ['automation.update', 'automation.pause', 'automation.resume', 'automation.delete'].includes(
      String(payload.tool)
    )
  ) {
    const input = record(view.input) ?? {};
    const name = automationTaskName(item, items, input);
    const action = {
      'automation.update': '修改定时任务',
      'automation.pause': '暂停定时任务',
      'automation.resume': '恢复定时任务',
      'automation.delete': '删除定时任务'
    }[String(payload.tool)]!;
    const reason = {
      'automation.update': '',
      'automation.pause':
        '暂停后不再安排新运行，并请求取消正在执行的运行；取消请求不代表已经停止。',
      'automation.resume': '恢复后按已保存的内容和时间运行，执行时仍需校验智能体和权限。',
      'automation.delete':
        '删除后不再安排新运行，保留已有运行记录，并请求取消正在执行的运行；取消请求不代表已经停止。'
    }[String(payload.tool)]!;
    return {
      itemId: item.itemId,
      runId: payload.runId,
      callId: typeof approval.callId === 'string' ? approval.callId : payload.callId,
      requestDigest: approval.requestDigest,
      action: interfaceCopy(action),
      ...(name ? { target: name } : {}),
      category: 'tool',
      ...(mode ? { mode } : {}),
      reason: interfaceCopy(reason),
      changes: [
        ...(!name
          ? [
              interfaceCopy('任务名称无法确认'),
              interfaceCopy('任务 ID：{{v0}}', {
                v0: typeof input.taskId === 'string' ? input.taskId : interfaceCopy('无法读取')
              })
            ]
          : []),
        ...(payload.tool === 'automation.update'
          ? automationChanges(input.changes, item, items)
          : [])
      ],
      more: 0
    };
  }
  const task = payload.tool === 'automation.create' ? record(record(view.input)?.task) : null;
  if (task) {
    const agent = automationAgent(item, items, task.agentId);
    const consent = record(task.researchConsent);
    const sources = Array.isArray(consent?.sources)
      ? consent.sources
          .map((source) => {
            const value = record(source);
            return `${textOf(value?.url)}（${value?.scope === 'prefix' ? interfaceCopy('目录及下属页面') : interfaceCopy('仅此页面')}）`;
          })
          .join('；')
      : '';
    return {
      itemId: item.itemId,
      runId: payload.runId,
      callId: typeof approval.callId === 'string' ? approval.callId : payload.callId,
      requestDigest: approval.requestDigest,
      action: interfaceCopy('创建定时任务'),
      target: textOf(task.name),
      category: 'tool',
      reason: interfaceCopy(
        '批准后将启用以下计划。结果保存在产品内，不开启外部发送；未来运行尚未发生。'
      ),
      changes: [
        ...automationSchedule(task.schedule),
        interfaceCopy('本期范围与要求：{{v0}}', { v0: textOf(task.prompt) }),
        ...(agent ? [agent] : []),
        ...automationResources(item, items, task.resources),
        interfaceCopy('允许读取：{{v0}}', {
          v0:
            sources ||
            interfaceCopy(
              Array.isArray(task.resources)
                ? '按插件方案配置，执行中按需请求批准'
                : '按智能体配置，执行中按需请求批准'
            )
        }),
        task.unattendedResearch === true
          ? interfaceCopy('权限：仅以上明确来源{{v0}}可无人值守执行；范围变化须重新确认。', {
              v0: consent?.htmlReports === true ? interfaceCopy('与站内 HTML 保存') : ''
            })
          : interfaceCopy('权限：工具执行仍按请求批准规则处理。')
      ],
      more: 0
    };
  }
  const officeReceipt = officeCallReceipt(item.payload);
  const office = Boolean(officeReceipt);
  const newDocumentName = office ? record(view.input)?.['文档名称'] : undefined;
  const targetName =
    view.subject ??
    officeTargetName(item, items) ??
    (typeof newDocumentName === 'string' && newDocumentName.trim() ? newDocumentName : undefined);
  const format = record(view.input)?.['格式'];
  const extensions: Record<string, string> = {
    docx: '.docx',
    xlsx: '.xlsx',
    pptx: '.pptx',
    markdown: '.md',
    text: '.txt'
  };
  const formatKey = typeof format === 'string' ? format.toLowerCase() : '';
  const extension = Object.hasOwn(extensions, formatKey) ? extensions[formatKey] : undefined;
  const formatInTitle = officeReceipt?.operation === 'create' && !!targetName && !!extension;
  const target =
    formatInTitle && !targetName!.toLowerCase().endsWith(extension!)
      ? `${targetName}${extension}`
      : targetName;
  const changes = (
    office ? officeChanges(view.input, formatInTitle) : toolChanges(view.input)
  ).filter((line) => !targetName || !line.endsWith(`：${targetName}`));
  return {
    itemId: item.itemId,
    runId: payload.runId,
    callId: typeof approval.callId === 'string' ? approval.callId : payload.callId,
    requestDigest: approval.requestDigest,
    action: view.label,
    ...(target ? { target } : {}),
    category: office ? 'edit' : view.category,
    ...(mode ? { mode } : {}),
    reason: reasonOf(mode, office, view.identity, target),
    changes: changes.slice(0, MAX_CHANGES),
    more: Math.max(0, changes.length - MAX_CHANGES),
    ...(changes.length > MAX_CHANGES || changes.some((line) => line.includes('…'))
      ? {
          fileContent: office ? JSON.stringify(view.input, null, 2) : changes.join('\n'),
          contentLabel: interfaceCopy('操作参数')
        }
      : {})
  };
}

export function pendingApprovals(items: readonly SessionItemView[]): ApprovalRequest[] {
  return items.flatMap((item) => {
    if (item.kind !== 'call') return [];
    const request = describeApproval(item, items);
    return request ? [request] : [];
  });
}

/** Only recorded decisions qualify; execution success and automatic policy grants do not. */
export function approvalResultStatus(
  payload: unknown
): 'approved' | 'rejected' | 'cancelled' | null {
  const approval = record(record(payload)?.approval);
  if (!approval || String(approval.decidedBy ?? '').startsWith('policy:')) return null;
  return ['approved', 'rejected', 'cancelled'].includes(String(approval.status))
    ? (approval.status as 'approved' | 'rejected' | 'cancelled')
    : null;
}

export function describeApprovalResult(item: SessionItemView, items: readonly SessionItemView[]) {
  const status = approvalResultStatus(item.payload);
  if (item.kind !== 'call' || !status) return null;
  const request = describeApprovalDetails(item, items, false);
  if (!request) return null;
  const submittedBy = record(record(item.payload)?.approval)?.decidedBy;
  return {
    ...(typeof submittedBy === 'string' && submittedBy ? { submittedBy } : {}),
    status,
    title: [request.action, request.target].filter(Boolean).join(' · '),
    result: interfaceCopy({ approved: '已允许', rejected: '已拒绝', cancelled: '已取消' }[status])
  };
}

/** Pending tool approvals described in the user's terms: what changes, where, and why it asks. */
import type { SessionItemView } from './types';
import { hasPendingApproval, officeTargetName, presentCall, record } from './callPresentation';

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
  target?: string;
  category: string;
  mode?: ApprovalMode;
  reason: string;
  changes: string[];
  /** Changes beyond the ones listed. */
  more: number;
}

const OFFICE_TOOLS = ['plugin.keeco-office', 'session.office'];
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
function officeChanges(input: unknown): string[] {
  const fields = record(input);
  if (!fields) return [];
  const commands = fields['修改内容'];
  if (Array.isArray(commands))
    return commands.map((command) => {
      const entry = record(command);
      if (!entry) return '修改内容';
      const action = typeof entry['操作'] === 'string' ? entry['操作'] : '修改内容';
      const find = entry['查找文字'] ?? entry['原文'];
      const replacement = entry['替换为'];
      if (typeof find === 'string' && typeof replacement === 'string')
        return `${action}：“${clip(find, 28)}” → “${clip(replacement, 28)}”`;
      const content = CONTENT_FIELDS.map((key) => textOf(entry[key])).find(Boolean);
      return content ? `${action}：${clip(content, 60)}` : action;
    });
  const lines: string[] = [];
  if (typeof fields['文档名称'] === 'string') lines.push(`文档名称：${fields['文档名称']}`);
  if (typeof fields['格式'] === 'string') lines.push(`格式：${fields['格式'].toUpperCase()}`);
  if (typeof fields['查找文字'] === 'string')
    lines.push(`查找文字：${clip(fields['查找文字'], 60)}`);
  return lines;
}

const FIELD_LABELS: Record<string, string> = {
  path: '文件',
  filePath: '文件',
  url: '网址',
  query: '搜索',
  command: '命令',
  cmd: '命令',
  cwd: '目录',
  content: '内容',
  text: '内容',
  message: '内容'
};

function toolChanges(input: unknown): string[] {
  const fields = record(input);
  if (!fields) {
    const text = textOf(input);
    return text ? [clip(text, 120)] : [];
  }
  return Object.entries(fields).flatMap(([key, value]) => {
    const text = typeof value === 'object' && value !== null ? '' : textOf(value);
    return text
      ? [`${FIELD_LABELS[key] ?? key}：${clip(text, key in FIELD_LABELS ? 120 : 60)}`]
      : [];
  });
}

function reasonOf(
  mode: ApprovalMode | undefined,
  category: string,
  office: boolean,
  operation: string,
  target: string | undefined
): string {
  const document = target ? `「${target}」` : '这份文档';
  const effect = office
    ? operation === 'confirm'
      ? `确认后，修改提案会写入${document}`
      : `${document}不是本会话中由 AI 生成的文件，修改它可能影响你原有的内容`
    : category === 'web' || category === 'search'
      ? '这一步会访问互联网或外部资料'
      : category === 'command'
        ? '这一步会在你的电脑上运行命令'
        : category === 'edit'
          ? '这一步会修改会话之外的文件'
          : '这一步的影响范围无法确认只限于本会话';
  if (mode === 'always_ask') return `${effect}。你选择了「请求批准」，此类操作会先征得你的同意。`;
  if (mode === 'on_demand') return `${effect}，属于需要你确认的操作。`;
  return `${effect}，需要你确认。`;
}

export function describeApproval(
  item: SessionItemView,
  items: readonly SessionItemView[]
): ApprovalRequest | null {
  const payload = record(item.payload);
  const approval = record(payload?.approval);
  if (
    !hasPendingApproval(item.payload) ||
    typeof payload?.runId !== 'string' ||
    typeof payload.callId !== 'string' ||
    typeof approval?.requestDigest !== 'string'
  )
    return null;
  const view = presentCall(item.payload);
  const office = OFFICE_TOOLS.includes(String(payload.tool));
  const target =
    view.subject ??
    officeTargetName(item, items) ??
    (typeof view.summary === 'string' ? view.summary : undefined);
  const mode =
    typeof approval.mode === 'string' && approval.mode in approvalModeLabels
      ? (approval.mode as ApprovalMode)
      : undefined;
  const changes = (office ? officeChanges(view.input) : toolChanges(view.input)).filter(
    (line) => !target || !line.endsWith(`：${target}`)
  );
  return {
    itemId: item.itemId,
    runId: payload.runId,
    callId: payload.callId,
    requestDigest: approval.requestDigest,
    action: view.label,
    ...(target ? { target } : {}),
    category: office ? 'edit' : view.category,
    ...(mode ? { mode } : {}),
    reason: reasonOf(mode, view.category, office, view.identity, target),
    changes: changes.slice(0, MAX_CHANGES),
    more: Math.max(0, changes.length - MAX_CHANGES)
  };
}

export function pendingApprovals(items: readonly SessionItemView[]): ApprovalRequest[] {
  return items.flatMap((item) => {
    if (item.kind !== 'call') return [];
    const request = describeApproval(item, items);
    return request ? [request] : [];
  });
}

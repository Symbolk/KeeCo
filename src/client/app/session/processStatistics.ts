/** Counted titles for a closed process group. DSH still owns segmentation, group
 * identity and the live title; this reads its ranked counts and the host's call
 * views for the files a change touched. */
import { projectFileActivity } from '@keeco/contracts';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { callClause, presentCall, record } from './callPresentation';
import type { ConversationProcessGroup } from './conversationProcessGroups';

const activityLabels: Record<string, string> = {
  thinking: '思考',
  read: '读取文件',
  readImage: '查看图片',
  search: '搜索资料',
  edit: '编辑文件',
  write: '写入文件',
  commands: '执行命令',
  code: '运行代码',
  webSearch: '搜索网页',
  webFetch: '读取网页',
  subagents: '委派任务',
  plan: '更新计划',
  questions: '提问',
  tools: '使用工具',
  context: '读取上下文'
};

/** Specialize a DSH activity label only when it accounts for every call of that kind. */
export function activityLabelsFor(group: ConversationProcessGroup): Record<string, string> {
  const labels = { ...activityLabels };
  let fileSearches = 0;
  let discoveries = 0;
  for (const entry of group.entries) {
    if (entry.kind !== 'item' || entry.item.kind !== 'call') continue;
    const tool = (entry.item.payload as { tool?: string } | null)?.tool;
    if (tool && projectFileActivity(tool) === 'fileFind') fileSearches++;
    if (tool === 'tools.load' || tool === 'capabilities.search') discoveries++;
  }
  for (const { kind, count } of group.summary.counts) {
    if (kind === 'search' && count === fileSearches) labels.search = '查找文件';
    if (kind === 'tools' && count === discoveries) labels.tools = '查看可用能力';
  }
  return labels;
}

export interface ChangedFile {
  /** Lexically normalized, so the same file reached by two spellings counts once. */
  path: string;
  name: string;
  targetId?: string;
}

export interface GroupStatistics {
  /** Reads, searches and fetches: one per call. */
  explore: number;
  /** Commands and code runs: one per call. */
  run: number;
  failed: number;
  /** Changed files in first-seen order. */
  files: ChangedFile[];
  /** Changes whose call named no path. Never folded into `files`. */
  unresolved: number;
  /** Remaining categories in DSH's ranking. */
  others: { kind: string; label: string; count: number }[];
}

const EXPLORE = new Set(['read', 'readImage', 'search', 'webSearch', 'webFetch']);
const RUN = new Set(['commands', 'code']);

/** Lexical normalization only: separators unified, `.` and `..` folded. */
export function normalizeChangedPath(path: string): string {
  const unified = path.replace(/\\/g, '/');
  const absolute = unified.startsWith('/');
  const parts: string[] = [];
  for (const part of unified.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop();
    else if (part !== '..' || !absolute) parts.push(part);
  }
  return (absolute ? '/' : '') + parts.join('/');
}

function changedPath(call: ReturnType<typeof presentCall>): string | undefined {
  if (call.activity?.targetId) return call.activity.target;
  const fields = record(call.input);
  const path = fields?.path ?? fields?.filePath ?? fields?.file_path ?? call.activity?.target;
  return typeof path === 'string' && path ? path : undefined;
}

/** The three counted clauses of a group plus whatever else DSH ranked into it. */
export function summarizeGroup(
  group: ConversationProcessGroup,
  labels: Record<string, string> = activityLabelsFor(group)
): GroupStatistics {
  const others: GroupStatistics['others'] = [];
  let rankedChanges = 0;
  for (const { kind, count } of group.summary.counts) {
    if (kind === 'edit' || kind === 'write') rankedChanges += count;
    else if (!EXPLORE.has(kind) && !RUN.has(kind))
      others.push({ kind, label: labels[kind] ?? labels.tools!, count });
  }
  // The three clauses follow the entries, so a live payload and a re-read agree.
  let explore = 0;
  let run = 0;
  let failed = 0;
  let changes = 0;
  let generic = 0;
  let unresolved = 0;
  const files = new Map<string, ChangedFile>();
  for (const entry of group.entries) {
    if (entry.kind !== 'item' || entry.item.kind !== 'call') continue;
    const call = presentCall(entry.item.payload);
    const match = callClause(call);
    if (!match) continue;
    if (match.generic) generic++;
    if (match.clause === 'change') changes++;
    if (call.status === 'failed') {
      failed++;
      continue;
    }
    if (match.clause === 'explore') explore++;
    else if (match.clause === 'run') run++;
    else {
      const path = changedPath(call);
      if (path) {
        const targetId = call.activity?.targetId;
        const normalized = targetId ? path : normalizeChangedPath(path);
        const key = targetId ? `resource:${targetId}` : normalized;
        if (!files.has(key)) {
          files.set(key, {
            path: normalized,
            name: targetId ? path : (normalized.split('/').filter(Boolean).pop() ?? normalized),
            ...(targetId ? { targetId } : {})
          });
        }
      } else unresolved++;
    }
  }
  // DSH ranked a change whose row is not among these entries: keep it as an unknown path.
  if (rankedChanges > changes) unresolved += rankedChanges - changes;
  // Entries moved into a clause leave the generic count DSH gave them.
  const tools = others.find((other) => other.kind === 'tools');
  if (tools && generic) tools.count -= generic;
  const remaining = others.filter((other) => other.count > 0);
  return {
    explore,
    run,
    failed,
    files: [...files.values()],
    unresolved,
    others: remaining
  };
}

/** Only Change (reasoning uncounted) may name its files in a collapsed header. */
export function changeOnly(statistics: GroupStatistics): boolean {
  return (
    statistics.files.length > 0 &&
    statistics.explore === 0 &&
    statistics.run === 0 &&
    statistics.others.length === 0
  );
}

/** The category whose icon leads a closed header: Change, Run, Explore, then the rest. */
export function statisticsActivity(statistics: GroupStatistics): string {
  if (statistics.files.length || statistics.unresolved) return 'edit';
  if (statistics.run) return 'commands';
  if (statistics.explore) return 'read';
  if (statistics.failed) return 'tools';
  return statistics.others[0]?.kind ?? 'thinking';
}

const counted = (count: number, one: string, other: string) =>
  interfaceCopy(count === 1 ? one : other, { v0: count });

/** Closed groups read as counted statistics; a group without calls reads as thought. */
export function closedGroupTitle(statistics: GroupStatistics): string {
  const parts = [
    statistics.explore > 0
      ? counted(statistics.explore, '已查阅 1 项', '已查阅 {{v0}} 项')
      : undefined,
    statistics.run > 0 ? counted(statistics.run, '已执行 1 命令', '已执行 {{v0}} 命令') : undefined,
    statistics.files.length > 0
      ? counted(statistics.files.length, '已修改 1 文件', '已修改 {{v0}} 文件')
      : undefined,
    statistics.unresolved > 0
      ? interfaceCopy('修改 {{v0}} 次（路径未知）', { v0: statistics.unresolved })
      : undefined,
    statistics.failed > 0 ? interfaceCopy('{{v0}} 项失败', { v0: statistics.failed }) : undefined,
    ...statistics.others.map(({ label, count }) =>
      interfaceCopy(`${label} {{v0}} 次`, { v0: count })
    )
  ].filter((part): part is string => part !== undefined);
  return parts.join(interfaceCopy('，')) || interfaceCopy('思考');
}

/** The running tail names its activity in progress; each activity is its own fixed phrase. */
export const liveActivityLabel = (labels: Record<string, string>, activity: string) =>
  interfaceCopy(`正在${labels[activity] ?? '处理'}`);

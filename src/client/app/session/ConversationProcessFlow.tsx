import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { projectFileActivity } from '@keeco/contracts';
import { dshProcessTitle } from '@keeco/session/conversation';
import { useRef, type ReactNode } from 'react';
import { ChatProcessGroup } from '@keeco/components/advanced/conversation/dsh/ChatProcessGroup';
import '@keeco/components/advanced/conversation/dsh/host.css';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import type { TimelineEntry } from './timelinePresentation';
import {
  conversationEntryKey,
  ConversationProcessGroups,
  type ConversationProcessGroup
} from './conversationProcessGroups';
import { QuestionResultSequence } from './QuestionResultSequence';
import { transcriptPolicy } from './sessionTranscriptPolicy';
import { presentCall } from './callPresentation';
import './conversation.css';

function groupsSteps(turnClosed: boolean) {
  return (
    transcriptPolicy.stepGrouping === 'collapsed' ||
    (transcriptPolicy.stepGrouping === 'history' && turnClosed)
  );
}

export interface GroupActivity {
  itemId: string;
  indicator: ReactNode;
  fallback: ReactNode;
}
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
function processTranslation(
  key: string,
  values: Record<string, string> | undefined,
  labels: Record<string, string>
): string {
  if (key.endsWith('sharedPrefix')) return interfaceCopy('已');
  if (key.endsWith('joinTwo')) return `${values?.first}、${values?.second}`;
  if (key.endsWith('comma')) return '、';
  if (key.endsWith('more')) return `${values?.title}${interfaceCopy('等操作')}`;
  return interfaceCopy('已{{v0}}', {
    v0: interfaceCopy(labels[key.split('.').at(-1)!] ?? '处理')
  });
}
function ProcessGroup({
  sessionId,
  group,
  grouped,
  visible,
  indicator,
  renderEntry,
  parallelGroup
}: {
  sessionId: string | undefined;
  group: ConversationProcessGroup;
  grouped: boolean;
  visible: boolean;
  indicator?: ReactNode;
  renderEntry: (entry: TimelineEntry) => ReactNode;
  parallelGroup: (entry: TimelineEntry) => string | undefined;
}) {
  const summary = group.summary;
  const labels = { ...activityLabels };
  let fileSearches = 0;
  let discoveries = 0;
  let workflowProgress: string | undefined;
  for (const entry of group.entries) {
    if (entry.kind !== 'item' || entry.item.kind !== 'call') continue;
    const tool = (entry.item.payload as { tool?: string } | null)?.tool;
    if (tool?.startsWith('plugin.native-')) {
      workflowProgress = presentCall(entry.item.payload).workflowProgress ?? workflowProgress;
    }
    if (tool && projectFileActivity(tool) === 'fileFind') fileSearches++;
    if (tool === 'tools.load' || tool === 'capabilities.search') discoveries++;
  }
  // Specialize a DSH activity label only when it accounts for every call of that kind.
  for (const { kind, count } of summary.counts) {
    if (kind === 'search' && count === fileSearches) labels.search = '查找文件';
    if (kind === 'tools' && count === discoveries) labels.tools = '查看可用能力';
  }
  const activity = group.closed
    ? (summary.counts[0]?.kind ?? 'thinking')
    : (summary.running ?? 'thinking');
  const label = group.closed
    ? dshProcessTitle(summary, (key, values) => processTranslation(key, values, labels))
    : interfaceCopy('正在{{v0}}', {
        v0: interfaceCopy(labels[activity] ?? '处理')
      });
  const title =
    workflowProgress ??
    (transcriptPolicy.liveProcessDetail && !group.closed && summary.runningDetail
      ? `${label} · ${summary.runningDetail}`
      : label);
  return (
    <ChatProcessGroup
      grouped={grouped}
      groupKey={group.key}
      disclosureKey={JSON.stringify([sessionId, 'group', group.key])}
      closed={group.closed}
      activity={activity}
      title={title}
      trailing={
        <>
          {group.hasFailure && (
            <StatusNotice as="span" tone="error" className="sess-process-failure">
              {interfaceCopy('· 含异常')}
            </StatusNotice>
          )}
          {indicator}
        </>
      }
      visible={visible}
      label={interfaceCopy('操作组：{{title}}', {
        title: group.hasFailure ? `${title} ${interfaceCopy('· 含异常')}` : title
      })}
    >
      <QuestionResultSequence
        entries={group.entries}
        parallelGroup={parallelGroup}
        renderEntry={(entry) => (
          <div key={conversationEntryKey(entry)} data-process-item-id={conversationEntryKey(entry)}>
            {renderEntry(entry)}
          </div>
        )}
      />
    </ChatProcessGroup>
  );
}

/** The whole Turn and its individual process ranges have independent disclosure.
 * Seats stay mounted across streaming, approval and settlement. Public messages
 * remain in sequence while process groups fold behind the Turn control. */
export default function ConversationProcessFlow({
  sessionId,
  entries,
  groupActivity,
  settled,
  open,
  answer,
  toolPreviews,
  foldReplies = false,
  runStates,
  renderEntry,
  urgent,
  parallelGroup
}: {
  sessionId: string | undefined;
  entries: readonly TimelineEntry[];
  groupActivity?: GroupActivity | undefined;
  settled: boolean;
  open: boolean;
  answer?: TimelineEntry;
  toolPreviews?: ReadonlySet<string>;
  foldReplies?: boolean;
  runStates?: ReadonlyMap<string, boolean>;
  renderEntry: (entry: TimelineEntry) => ReactNode;
  urgent: (entry: TimelineEntry) => boolean;
  parallelGroup: (entry: TimelineEntry) => string | undefined;
}) {
  const grouping = useRef<ConversationProcessGroups | null>(null);
  grouping.current ??= new ConversationProcessGroups();
  const flow = grouping.current.replace(
    entries,
    settled,
    toolPreviews,
    foldReplies,
    runStates,
    urgent
  );
  const activeGroup =
    groupActivity &&
    flow.find(
      (seat) =>
        seat.kind === 'group' &&
        !seat.closed &&
        (foldReplies || groupsSteps(seat.turnClosed)) &&
        seat.entries.some((entry) => conversationEntryKey(entry) === groupActivity.itemId)
    );
  const groups = new Map(
    flow.flatMap((seat) =>
      seat.kind === 'group' ? [[conversationEntryKey(seat.entries[0]!), seat] as const] : []
    )
  );
  const seats = flow.map((seat) => (seat.kind === 'group' ? seat.entries[0]! : seat.entry));
  return (
    <>
      <QuestionResultSequence
        entries={seats}
        isHidden={(entry) => !open && entry !== answer && !urgent(entry)}
        keyOf={(entry) =>
          groups.get(conversationEntryKey(entry))?.key ?? conversationEntryKey(entry)
        }
        renderEntry={(entry) => {
          const key = conversationEntryKey(entry);
          const group = groups.get(key);
          return group ? (
            <ProcessGroup
              sessionId={sessionId}
              key={group.key}
              group={group}
              grouped={foldReplies || groupsSteps(group.turnClosed)}
              indicator={activeGroup === group ? groupActivity?.indicator : undefined}
              visible={open || group.entries.some(urgent)}
              renderEntry={renderEntry}
              parallelGroup={parallelGroup}
            />
          ) : (
            <div
              key={key}
              data-process-item-id={key}
              data-final-answer={entry === answer || undefined}
              data-turn-process-answer={(!open && entry === answer) || undefined}
              hidden={!open && entry !== answer && !urgent(entry)}
            >
              {renderEntry(entry)}
            </div>
          );
        }}
      />
      {!activeGroup && groupActivity?.fallback}
    </>
  );
}

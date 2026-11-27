import { StatusNotice } from '@keeco/components/basic/StatusNotice';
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
import { ChangeFileChips } from './ChangeFileChips';
import {
  activityLabelsFor,
  changeOnly,
  closedGroupTitle,
  liveActivityLabel,
  statisticsActivity,
  summarizeGroup
} from './processStatistics';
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
  const labels = activityLabelsFor(group);
  const statistics = summarizeGroup(group, labels);
  let workflowProgress: string | undefined;
  for (const entry of group.entries) {
    if (entry.kind !== 'item' || entry.item.kind !== 'call') continue;
    const tool = (entry.item.payload as { tool?: string } | null)?.tool;
    if (tool?.startsWith('plugin.native-'))
      workflowProgress = presentCall(entry.item.payload).workflowProgress ?? workflowProgress;
  }
  // A closed group reads as counted statistics; the running tail keeps its live activity.
  const activity = group.closed ? statisticsActivity(statistics) : (summary.running ?? 'thinking');
  const label = group.closed ? closedGroupTitle(statistics) : liveActivityLabel(labels, activity);
  const title =
    workflowProgress ??
    (transcriptPolicy.liveProcessDetail && !group.closed && summary.runningDetail
      ? `${label} · ${summary.runningDetail}`
      : label);
  // Only a group that changed files and did nothing else names them in its header.
  const files = group.closed && changeOnly(statistics) ? statistics.files : undefined;
  const collapsedTitle = files ? (
    <>
      {files.length === 1 && !statistics.unresolved ? interfaceCopy('已修改') : title}
      <ChangeFileChips files={files} />
    </>
  ) : undefined;
  // One member is its own row: a counted header would only hide the call behind a click.
  if (grouped && group.entries.length === 1) {
    const entry = group.entries[0]!;
    return (
      <div
        className="sess-process-single"
        data-chat-group-key={group.key}
        data-chat-flow-key={group.key}
        data-chat-anchor-key={`group:${group.key}`}
        hidden={!visible}
      >
        <div data-process-item-id={conversationEntryKey(entry)}>{renderEntry(entry)}</div>
        {indicator}
      </div>
    );
  }
  return (
    <ChatProcessGroup
      grouped={grouped}
      groupKey={group.key}
      disclosureKey={JSON.stringify([sessionId, 'group', group.key])}
      closed={group.closed}
      activity={activity}
      title={title}
      collapsedTitle={collapsedTitle}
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

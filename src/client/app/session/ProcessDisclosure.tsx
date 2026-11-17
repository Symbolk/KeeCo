import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import type { ReactNode } from 'react';
import { useSessionDisclosure } from '@keeco/components/advanced/conversation/useSessionDisclosure';
import { transcriptPolicy } from './sessionTranscriptPolicy';
import { ChatTurnProcess } from '@keeco/components/advanced/conversation/dsh/ChatTurnProcess';
import type { ProcessEntry, TimelineEntry } from './timelinePresentation';
import type { SessionItemView } from './types';
import { callFamily, delegationGroups, hasPendingApproval } from './callPresentation';
import ConversationProcessFlow, { type GroupActivity } from './ConversationProcessFlow';

/** Keep foreground steps in reading order. Background work starts folded. */
export default function ProcessDisclosure({
  process,
  inline = [],
  answer,
  items,
  renderEntry,
  toolPreviews,
  background = false,
  groupActivity
}: {
  process?: ProcessEntry | undefined;
  inline?: TimelineEntry[];
  answer?: TimelineEntry | undefined;
  items: readonly SessionItemView[];
  renderEntry: (entry: TimelineEntry) => ReactNode;
  toolPreviews?: ReadonlySet<string>;
  background?: boolean;
  groupActivity?: GroupActivity | undefined;
}) {
  const entries = [...(process?.entries ?? inline), ...(answer ? [answer] : [])].filter((entry) => {
    if (entry.kind !== 'item') return true;
    // A completed model dispatch has no visible row. It must not split adjacent file operations.
    if (
      entry.item.kind === 'call' &&
      entry.item.process?.kind === 'model' &&
      entry.item.process.status === 'succeeded' &&
      !hasPendingApproval(entry.item.payload)
    )
      return false;
    const decision = (
      entry.item.payload as { decision?: { providerKind: string; status: string } } | null
    )?.decision;
    // Automatic recovery/completion choices are retained audit facts. The Chat
    // shows the failed operation, subsequent activity and actual turn outcome.
    return !(decision && decision.providerKind !== 'human' && decision.status === 'applied');
  });
  const sessionId = items[0]?.sessionId;
  const [expanded, setExpanded] = useSessionDisclosure(
    JSON.stringify([sessionId, 'turn', process?.currentRunId ?? process?.key]),
    !background
  );
  const hasProcessContent = entries.some(
    (entry) =>
      entry !== answer &&
      (entry.kind === 'preview'
        ? toolPreviews?.has(entry.itemId)
        : !['agent_message', 'question'].includes(entry.item.kind) || background)
  );
  const foldable =
    hasProcessContent &&
    !!process?.settled &&
    !process.running &&
    process.outcome === 'succeeded' &&
    transcriptPolicy.foldCompletedTurns;
  const open = !foldable || expanded;
  const turnLabel =
    process?.outcome === 'failed'
      ? interfaceCopy('执行遇到问题')
      : ['canceled', 'cancelled'].includes(process?.outcome ?? '')
        ? interfaceCopy('已停止')
        : process?.duration
          ? interfaceCopy('用时 {{v0}}', { v0: process.duration })
          : interfaceCopy('已完成');
  const urgent = (entry: TimelineEntry) => {
    if (entry.kind !== 'item') return false;
    if (entry.item.kind === 'agent_message') return !background || process?.outcome === 'failed';
    if (entry.item.kind === 'question') return true;
    if (entry.item.kind === 'plan' && process?.outcome === 'failed') return true;
    return callFamily([entry.item], items).some((item) => hasPendingApproval(item.payload));
  };
  const roots = entries.flatMap((entry) => (entry.kind === 'item' ? [entry.item] : []));
  const parallel = delegationGroups(callFamily(roots, items));
  const problem = [
    process?.outcome === 'failed' ? interfaceCopy('执行遇到问题') : undefined,
    process?.observation === 'partial'
      ? interfaceCopy('已同步部分记录')
      : process?.observation === 'unavailable'
        ? interfaceCopy('同步暂不可用，正在重试')
        : undefined
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <section className="sess-process" aria-label={process ? interfaceCopy('处理过程') : undefined}>
      {process?.settled && !process.running ? (
        <ChatTurnProcess
          turnKey={process.key}
          label={turnLabel}
          open={open}
          foldable={foldable}
          onToggle={() => setExpanded(!open)}
        />
      ) : null}
      {process?.observation && problem ? <p>{problem}</p> : null}
      <ConversationProcessFlow
        sessionId={sessionId}
        entries={entries}
        groupActivity={groupActivity}
        settled={!!process?.settled}
        runStates={process?.runStates}
        open={open}
        answer={answer}
        toolPreviews={toolPreviews}
        foldReplies={background}
        urgent={urgent}
        parallelGroup={(entry) =>
          entry.kind === 'item' ? parallel.get(entry.item.itemId) : undefined
        }
        renderEntry={renderEntry}
      />
    </section>
  );
}

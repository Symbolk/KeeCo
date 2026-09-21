import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { ChevronRight, Lightbulb } from 'lucide-react';
import { processLineSummary } from './useProcessDisclosure';
import type { CollaborationRunView } from '@tlaic/shared/api';
import type { CollaborationAssistantMessage } from './collaborationMessageTimeline';
import { buildCollaborationProcessStream } from './collaborationInvocationGroups';
import { CollaborationRunInvocationTrace } from './CollaborationRunInvocationTrace';
import './CollaborationInlineProcess.css';
import { useCollaborationTypewriter } from './useCollaborationTypewriter';

/** Each author/turn owns its process stream, including independently running calls. */
export function CollaborationInlineProcess({
  run,
  message,
  active,
  running,
  renderMessage
}: {
  run: CollaborationRunView;
  message: CollaborationAssistantMessage;
  active: boolean;
  running: boolean;
  renderMessage?: (text: string, streaming: boolean) => ReactNode;
}) {
  const entries = buildCollaborationProcessStream(
    message.deltas.filter((delta) => delta.kind === 'reasoning' || Boolean(renderMessage)),
    message.invocations
  );
  return (
    <div className="collaboration-inline-process">
      {entries.map((entry, index) => {
        const latest = active && index === entries.length - 1;
        if (entry.kind === 'reasoning') {
          return (
            <details key={entry.id} open={latest} className="collaboration-inline-think">
              <summary aria-label="思考摘要">
                <Lightbulb size={14} aria-hidden />
                <span>思考摘要</span>
                <span className="collaboration-inline-preview" aria-hidden>
                  · {processLineSummary(entry.text, latest).slice(0, 96)}
                </span>
                <ChevronRight className="collaboration-inline-chevron" size={14} aria-hidden />
              </summary>
              <ThinkingText text={entry.text} active={latest} />
            </details>
          );
        }
        if (entry.kind === 'message')
          return <div key={entry.id}>{renderMessage?.(entry.text, latest)}</div>;
        return (
          <CollaborationRunInvocationTrace
            key={entry.kind === 'plugin' ? entry.id : entry.item.id}
            run={run}
            items={entry.kind === 'plugin' ? entry.calls : [entry.item]}
            running={running}
          />
        );
      })}
    </div>
  );
}

function ThinkingText({ text, active }: { text: string; active: boolean }) {
  const shown = useCollaborationTypewriter(text, active);
  const body = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  useLayoutEffect(() => {
    if (active && following.current && body.current) {
      body.current.scrollTop = body.current.scrollHeight;
    }
  }, [shown, active]);
  return (
    <div
      ref={body}
      tabIndex={0}
      role="region"
      aria-label="思考摘要内容"
      className={active ? 'is-streaming' : undefined}
      onScroll={() => {
        const node = body.current;
        if (node) following.current = node.scrollHeight - node.clientHeight - node.scrollTop < 32;
      }}
    >
      {shown}
    </div>
  );
}

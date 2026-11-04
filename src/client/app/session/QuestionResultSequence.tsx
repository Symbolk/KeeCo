import { Fragment, type ReactNode } from 'react';
import type { PresentationEntry } from './timelinePresentation';

/** Join adjacent question receipts without moving them across recorded events. */
export function QuestionResultSequence<T extends PresentationEntry>({
  entries,
  renderEntry
}: {
  entries: readonly T[];
  renderEntry: (entry: T) => ReactNode;
}) {
  const groups: { key: string; question: boolean; children: ReactNode[] }[] = [];
  for (const entry of entries) {
    const key =
      entry.kind === 'turn' ? entry.key : entry.kind === 'item' ? entry.item.itemId : entry.itemId;
    const content = renderEntry(entry);
    if (entry.kind === 'item' && entry.item.kind === 'question') {
      if (content == null) continue;
      let group = groups.at(-1);
      if (!group?.question) {
        group = { key, question: true, children: [] };
        groups.push(group);
      }
      group.children.push(<div key={key}>{content}</div>);
    } else {
      groups.push({ key, question: false, children: [content] });
    }
  }
  return (
    <>
      {groups.map((group) =>
        group.question ? (
          <div className="sess-question-results" key={group.key}>
            {group.children}
          </div>
        ) : (
          <Fragment key={group.key}>{group.children}</Fragment>
        )
      )}
    </>
  );
}

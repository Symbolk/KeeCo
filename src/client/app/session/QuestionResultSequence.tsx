import { Fragment, type ReactNode } from 'react';
import type { PresentationEntry } from './timelinePresentation';

/** Join adjacent question receipts without moving them across recorded events. */
export function QuestionResultSequence<T extends PresentationEntry>({
  entries,
  parallelGroup,
  renderEntry
}: {
  entries: readonly T[];
  parallelGroup?: ((entry: T) => string | undefined) | undefined;
  renderEntry: (entry: T) => ReactNode;
}) {
  const groups: { key: string; question: boolean; parallel?: string; children: ReactNode[] }[] = [];
  const branchGroups = new Map<string, (typeof groups)[number]>();
  for (const entry of entries) {
    const key =
      entry.kind === 'turn' ? entry.key : entry.kind === 'item' ? entry.item.itemId : entry.itemId;
    const content = renderEntry(entry);
    const parallel = parallelGroup?.(entry);
    if (parallel) {
      let group = branchGroups.get(parallel);
      if (!group) {
        group = { key, parallel, question: false, children: [] };
        groups.push(group);
        branchGroups.set(parallel, group);
      }
      group.children.push(<div key={key}>{content}</div>);
      continue;
    }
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
        group.parallel ? (
          <div className="sess-parallel-branches" key={group.key}>
            {group.children}
          </div>
        ) : group.question ? (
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

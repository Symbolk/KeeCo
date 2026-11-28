/** DSH ui-chat ReasoningRow at 477b4f4. KeeCo supplies the published summary and Markdown renderer. */
import { memo, useContext, type ReactNode } from 'react';
import { ProcessGroupContext } from './groupContext';
import { IconThinkOutlineRegular } from './process-icons';
import { DisclosureRow } from './DisclosureRow';
import css from './ReasoningRow.module.css';
import './host.css';

const THINK_ICON = <IconThinkOutlineRegular size={14} />;

function firstLine(text: string): string {
  const newline = text.indexOf('\n');
  return newline === -1 ? text : text.slice(0, newline);
}

function latestCompletedParagraphFirstLine(text: string): string {
  let summary = '';
  let paragraphStart = 0;
  const separator = /\r?\n(?:[\t ]*\r?\n)+/g;
  while (true) {
    const nextParagraph = separator.exec(text);
    const paragraphEnd =
      nextParagraph === null ? text.length : nextParagraph.index + nextParagraph[0].indexOf('\n');
    const newline = text.indexOf('\n', paragraphStart);
    if (newline !== -1 && newline <= paragraphEnd) {
      const candidate = text.slice(paragraphStart, newline).trim();
      if (candidate !== '') summary = candidate;
    }
    if (nextParagraph === null) return summary;
    paragraphStart = nextParagraph.index + nextParagraph[0].length;
  }
}

export const ReasoningRow = memo(function ReasoningRow({
  text,
  title,
  running,
  settledPreview,
  expanded,
  onToggle,
  children
}: {
  text: string;
  title: string;
  running: boolean;
  settledPreview: boolean;
  expanded: boolean;
  onToggle(): void;
  children: ReactNode;
}) {
  const grouped = useContext(ProcessGroupContext);
  const summaryText = running
    ? latestCompletedParagraphFirstLine(text) || firstLine(text)
    : firstLine(text);
  const summary = summaryText.replaceAll('**', '');
  const preview = !expanded && summary !== '' && (running || settledPreview);
  return (
    <div
      className={`sess-dsh sess-reasoning ${css.root}`}
      data-variant="think"
      data-state={running ? 'running' : 'ok'}
      data-expanded={expanded || undefined}
      data-preview={preview || undefined}
    >
      <DisclosureRow
        rowClassName={css.row}
        leadingClassName={css.leading}
        titleClassName={css.title}
        chevronClassName={css.chevron}
        icon={THINK_ICON}
        title={title}
        ariaLabel={title}
        open={expanded}
        expandable
        expandOnRowClick
        previewChevron={false}
        onToggle={onToggle}
        showLeading={!grouped}
        trailingChevron={grouped || !expanded}
        collapsedContent={
          preview ? (
            <>
              <span className={css.separator} aria-hidden />
              <span className={css.summary} data-streaming={running || undefined}>
                <span className={css.summaryText}>{summary}</span>
              </span>
            </>
          ) : null
        }
      >
        <div className={css.thinkBody}>{children}</div>
      </DisclosureRow>
    </div>
  );
});

import type { ReactNode } from 'react';
import { EnterpriseResourceMark } from '@keeco/components/basic/EnterpriseResourceMark';
import { DisclosureRow } from '@keeco/components/advanced/conversation/dsh/DisclosureRow';
import clsx from 'clsx';
import { TextShimmer } from '@keeco/components/advanced/conversation/dsh/TextShimmer';
import css from '@keeco/components/advanced/conversation/dsh/ToolRow.module.css';
import { toolIcon } from '../tool-presentation/toolIcon';
import '@keeco/components/advanced/conversation/dsh/host.css';

/** The DSH disclosure owns keyboard, expansion and running presentation. */
export default function HostToolRow({
  label,
  title,
  hint,
  errorSummary,
  resultTone,
  enterpriseProvided,
  category,
  status,
  running,
  open,
  onToggle,
  summary,
  failed,
  stopped,
  providerLink,
  subject,
  fileLink,
  diffCount,
  grouped
}: {
  label: string;
  title?: string;
  hint?: string;
  errorSummary?: string;
  resultTone?: 'error' | 'warning';
  enterpriseProvided?: boolean;
  category: string;
  status?: string;
  running: boolean;
  open: boolean;
  onToggle(): void;
  summary?: string;
  failed?: boolean;
  stopped?: boolean;
  providerLink?: ReactNode;
  /** What the action acted on, right after its verb and before any separator: the file it
   * touched, or else the command it ran. It replaces the summary's first part. */
  subject?: ReactNode;
  /** A delivered report, document or resource kept beside the summary. */
  fileLink?: ReactNode;
  /** Lines a change added and removed, shown right after the subject. */
  diffCount?: ReactNode;
  /** True inside a process group: no leading glyph, a trailing chevron instead. */
  grouped?: boolean;
}) {
  const Icon = toolIcon(category);
  const failureLine = failed ? errorSummary?.split(/\r?\n/, 1)[0] : undefined;
  const summaryText = failureLine || summary || status;
  const tone = clsx(
    (failed || resultTone === 'error') && css.errorSummary,
    (stopped || resultTone === 'warning') && css.stoppedSummary
  );
  const separator = <span className={css.sep} aria-hidden data-shimmer-decoration />;
  const statusSuffix =
    status && summaryText !== status && !failed && !stopped ? (
      <TextShimmer className={clsx(css.summarySuffix, tone)}>{status}</TextShimmer>
    ) : null;
  // After the subject: what the action found, or how it ended. A plain success adds nothing.
  const detail = failureLine ?? summary ?? status;
  const collapsedContent = subject ? (
    <>
      <span className="sess-tool-subject">{subject}</span>
      {diffCount}
      {detail ? (
        <>
          {separator}
          <TextShimmer className={clsx(css.summary, tone)}>{detail}</TextShimmer>
        </>
      ) : null}
      {statusSuffix}
    </>
  ) : (
    (summaryText || diffCount) && (
      <>
        {summaryText ? (
          <>
            {separator}
            <TextShimmer className={clsx(css.summary, tone)}>{summaryText}</TextShimmer>
          </>
        ) : null}
        {diffCount}
        {statusSuffix}
      </>
    )
  );
  return (
    <DisclosureRow
      className={`sess-dsh ${css.root}`}
      rowClassName={css.row}
      leadingClassName={css.leading}
      titleClassName={css.title}
      chevronClassName={css.chevron}
      icon={<Icon aria-hidden />}
      title={title ?? label}
      ariaLabel={label}
      hint={hint}
      open={open}
      expandable
      onToggle={onToggle}
      running={running}
      expandOnRowClick
      keepContentWhenOpen
      showLeading={!grouped}
      trailingChevron={grouped}
      collapsedContent={collapsedContent}
      headerAccessory={
        fileLink || providerLink || enterpriseProvided ? (
          <span className="sess-dsh-tool-accessory">
            <EnterpriseResourceMark enterprise={enterpriseProvided === true} />
            {providerLink}
            {fileLink}
          </span>
        ) : undefined
      }
    />
  );
}

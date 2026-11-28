import type { ReactNode } from 'react';
import { EnterpriseResourceMark } from '@keeco/components/basic/EnterpriseResourceMark';
import { DisclosureRow } from '@keeco/components/advanced/conversation/dsh/DisclosureRow';
import clsx from 'clsx';
import { TextShimmer } from '@keeco/components/advanced/conversation/dsh/TextShimmer';
import css from '@keeco/components/advanced/conversation/dsh/ToolRow.module.css';
import { toolIcon } from '../tool-presentation/toolIcon';
import { ToolPermissionRecord } from './ToolPermissionRecord';
import '@keeco/components/advanced/conversation/dsh/host.css';

/** The DSH disclosure owns keyboard, expansion and running presentation. */
export default function HostToolRow({
  label,
  title,
  descriptionId,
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
  permissionNotice,
  subject,
  fileLink,
  diffCount,
  grouped
}: {
  label: string;
  title?: string;
  descriptionId?: string | undefined;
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
  permissionNotice?: string | undefined;
  /** The file, query or command that follows the verb. */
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
  const detail = failureLine || summary || status;
  const tone = clsx(
    (failed || resultTone === 'error') && css.errorSummary,
    (stopped || resultTone === 'warning') && css.stoppedSummary
  );
  const subjectText = typeof subject === 'string' ? subject : undefined;
  const collapsedContent = (
    <>
      {subject && (
        <span
          className={clsx('sess-tool-subject', subjectText && 'sess-tool-subject-text')}
          title={subjectText}
        >
          {subject}
        </span>
      )}
      {diffCount}
      {detail && <TextShimmer className={clsx(css.summary, tone)}>{detail}</TextShimmer>}
      {status && detail !== status && !failed && !stopped && (
        <TextShimmer className={clsx(css.summarySuffix, tone)}>{status}</TextShimmer>
      )}
    </>
  );
  return (
    <DisclosureRow
      className={`sess-dsh ${css.root}`}
      rowClassName={css.row}
      contentLayoutClassName={css.content}
      leadingClassName={css.leading}
      titleClassName={css.title}
      chevronClassName={css.chevron}
      icon={<Icon aria-hidden />}
      title={title ?? label}
      ariaLabel={label}
      ariaDescribedBy={descriptionId}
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
        fileLink || providerLink || enterpriseProvided || permissionNotice ? (
          <span className="sess-dsh-tool-accessory">
            {fileLink}
            {providerLink}
            <EnterpriseResourceMark enterprise={enterpriseProvided === true} />
            {permissionNotice && <ToolPermissionRecord notice={permissionNotice} />}
          </span>
        ) : undefined
      }
    />
  );
}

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
  fileLink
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
  fileLink?: ReactNode;
}) {
  const Icon = toolIcon(category);
  const failureLine = failed ? errorSummary?.split(/\r?\n/, 1)[0] : undefined;
  const summaryText = failureLine || summary || status;
  const tone = clsx(
    (failed || resultTone === 'error') && css.errorSummary,
    (stopped || resultTone === 'warning') && css.stoppedSummary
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
      collapsedContent={
        summaryText && (
          <>
            <span className={css.sep} aria-hidden data-shimmer-decoration />
            <span className={clsx(css.summary, tone)}>
              <TextShimmer>{summaryText}</TextShimmer>
            </span>
            {status && summaryText !== status && !failed && !stopped && (
              <TextShimmer className={clsx(css.summarySuffix, tone)}>{status}</TextShimmer>
            )}
          </>
        )
      }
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

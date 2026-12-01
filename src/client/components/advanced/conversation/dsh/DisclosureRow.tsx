import { memo, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import clsx from 'clsx';
import { DisclosureChevron } from './process-icons';
import { TextShimmer } from './TextShimmer.tsx';
import css from './DisclosureRow.module.css';

/** Shared 24px process row: tertiary text and icons, secondary on hover. */
export interface DisclosureRowProps {
  icon: ReactNode;
  title: string;
  ariaLabel?: string;
  ariaDescribedBy?: string | undefined;
  ariaControls?: string;
  hint?: string;
  open: boolean;
  expandable: boolean;
  onToggle: () => void;
  /** Animate the complete header while its owning operation is running. */
  running?: boolean | undefined;
  /** Makes the title row the disclosure target; with an accessory, it shrinks to its content width. */
  expandOnRowClick?: boolean | undefined;
  /** Replaces the collapsed icon with a chevron on hover or keyboard focus. */
  previewChevron?: boolean | undefined;
  /** Keeps `collapsedContent` inline while open. */
  keepContentWhenOpen?: boolean | undefined;
  collapsedContent?: ReactNode;
  /** Independent action beside the title, outside the disclosure target and shimmer. */
  headerAccessory?: ReactNode;
  children?: ReactNode;
  className?: string | undefined;
  rowClassName?: string | undefined;
  /** Sizing class for the header text area, beside the leading icon. */
  contentClassName?: string | undefined;
  /** Layout class shared by the header text and its decorative copy. */
  contentLayoutClassName?: string | undefined;
  leadingClassName?: string | undefined;
  chevronClassName?: string | undefined;
  titleClassName?: string | undefined;
  /** False inside a process group, where rows align with the header text and carry no leading glyph. */
  showLeading?: boolean | undefined;
  /** Shows a disclosure chevron after the content on hover or focus, where no leading glyph can turn into one. */
  trailingChevron?: boolean | undefined;
}

/**
 * Render one disclosure header and its controlled expanded content.
 * Shallow prop comparison requires stable callbacks and React nodes to skip unchanged renders.
 * @param props - Visual content, controlled state, and interaction policy.
 * @returns the disclosure row.
 */
export const DisclosureRow = memo(function DisclosureRow({
  icon,
  title,
  ariaLabel,
  ariaDescribedBy,
  ariaControls,
  hint,
  open,
  expandable,
  onToggle,
  running = false,
  expandOnRowClick = false,
  previewChevron = expandable,
  keepContentWhenOpen = false,
  collapsedContent,
  headerAccessory,
  children,
  className,
  rowClassName,
  contentClassName,
  contentLayoutClassName,
  leadingClassName,
  chevronClassName,
  titleClassName,
  showLeading = true,
  trailingChevron = false
}: DisclosureRowProps) {
  const rowExpands = expandable && expandOnRowClick;
  const toggleFromLeading = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    onToggle();
  };
  const toggleFromKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!rowExpands || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    onToggle();
  };
  const collapsedLeading = previewChevron ? (
    <>
      <span className={css.iconIdle}>{icon}</span>
      <DisclosureChevron expanded={false} className={clsx(chevronClassName, css.chevronHover)} />
    </>
  ) : (
    icon
  );
  const leading = open ? (
    <DisclosureChevron expanded className={chevronClassName} />
  ) : (
    collapsedLeading
  );
  const trailing = trailingChevron && expandable && (
    <span className={clsx(css.trailing, open && css.trailingOpen)} data-summary-chevron aria-hidden>
      <DisclosureChevron expanded={open} />
    </span>
  );

  return (
    <div className={clsx(css.root, className)} data-open={open || undefined}>
      <div
        className={css.header}
        data-disclosure-header
        data-has-accessory={!!headerAccessory || undefined}
      >
        <div
          className={clsx(css.row, rowClassName)}
          data-disclosure-row
          data-expandable={rowExpands || undefined}
          aria-label={ariaLabel}
          aria-describedby={ariaDescribedBy}
          aria-controls={ariaControls}
          title={hint}
          role={rowExpands ? 'button' : undefined}
          tabIndex={rowExpands ? 0 : undefined}
          aria-expanded={rowExpands ? open : undefined}
          onClick={rowExpands ? onToggle : undefined}
          onKeyDown={rowExpands ? toggleFromKeyboard : undefined}
        >
          {showLeading ? (
            expandable && !rowExpands ? (
              <button
                type="button"
                className={clsx(css.leading, leadingClassName)}
                aria-label={title}
                aria-expanded={open}
                onClick={toggleFromLeading}
              >
                {leading}
              </button>
            ) : (
              <span className={clsx(css.leading, leadingClassName)}>{leading}</span>
            )
          ) : null}
          <TextShimmer
            active={running}
            className={contentClassName}
            contentClassName={contentLayoutClassName}
          >
            <TextShimmer className={clsx(css.title, titleClassName)}>{title}</TextShimmer>
            {(keepContentWhenOpen || !open) && collapsedContent}
          </TextShimmer>
          {!headerAccessory && trailing}
        </div>
        {headerAccessory && trailing ? (
          <span className={css.accessory}>
            {headerAccessory}
            {trailing}
          </span>
        ) : (
          headerAccessory
        )}
      </div>
      {open && children}
    </div>
  );
});

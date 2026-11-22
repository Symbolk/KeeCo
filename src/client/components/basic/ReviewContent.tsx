import { StatusNotice } from './StatusNotice';
import { useRef, useState, type KeyboardEvent } from 'react';
import { Popover } from 'antd';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import './ReviewContent.css';

function ReviewSection({ label, content }: { label: string; content: string }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dismiss = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    trigger.current?.focus();
    setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      trigger={['hover', 'focus', 'click']}
      placement="topLeft"
      title={label}
      content={
        <pre className="keeco-review-full" tabIndex={0} onKeyDown={dismiss}>
          {content}
        </pre>
      }
    >
      <button
        ref={trigger}
        type="button"
        className="keeco-review-preview"
        aria-label={interfaceCopy('{{v0}}，查看全文', { v0: label })}
        aria-expanded={open}
        onKeyDown={dismiss}
      >
        <span className="keeco-review-label">{label}</span>
        <span className="keeco-review-text">{content}</span>
      </button>
    </Popover>
  );
}

/** Compact previews retain exact text; the same content is readable on hover, focus or tap. */
export function ReviewContent({
  label,
  sections,
  notice
}: {
  label: string;
  sections: readonly { label?: string; content: string }[];
  notice?: string;
}) {
  useInterfaceLanguage();
  return (
    <section className="keeco-review-content" aria-label={label}>
      {notice && (
        <StatusNotice as="p" tone="info" role="status">
          {notice}
        </StatusNotice>
      )}
      <div className="keeco-review-sections">
        {sections.map((section, index) => (
          <ReviewSection key={index} label={section.label ?? label} content={section.content} />
        ))}
      </div>
    </section>
  );
}

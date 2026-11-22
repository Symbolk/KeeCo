import { forwardRef, type ComponentPropsWithoutRef } from 'react';
import { Disclosure } from '../basic/Disclosure';
import './ConversationContent.css';

type ContentKind =
  | 'citation'
  | 'task'
  | 'file'
  | 'attachment'
  | 'pinned-message'
  | 'working-file'
  | 'plan'
  | 'process'
  | 'scroll-hint'
  | 'source-link';

/** Content cards retain native document flow; action-button chrome must not reshape their content. */
export const ConversationContentButton = forwardRef<
  HTMLButtonElement,
  ComponentPropsWithoutRef<'button'> & { kind: ContentKind; compact?: boolean }
>(function ConversationContentButton({ kind, compact, className, type = 'button', ...props }, ref) {
  return (
    <button
      {...props}
      ref={ref}
      type={type}
      data-content-kind={kind}
      data-compact={compact || undefined}
      className={['keeco-conversation-content', className].filter(Boolean).join(' ')}
    />
  );
});

export function ConversationFileSurface({
  className,
  compact,
  ...props
}: ComponentPropsWithoutRef<'div'> & { compact?: boolean }) {
  return (
    <div
      {...props}
      data-content-kind="file"
      data-compact={compact || undefined}
      className={['keeco-conversation-content', className].filter(Boolean).join(' ')}
    />
  );
}

const ConversationDisclosureRoot = forwardRef<
  HTMLDetailsElement,
  ComponentPropsWithoutRef<typeof Disclosure> & { presentation?: 'reasoning' | 'creation' }
>(function ConversationDisclosure({ presentation = 'reasoning', className, ...props }, ref) {
  return (
    <Disclosure
      {...props}
      ref={ref}
      data-presentation={presentation}
      className={['keeco-conversation-disclosure', className].filter(Boolean).join(' ')}
    />
  );
});
export const ConversationDisclosure = Object.assign(ConversationDisclosureRoot, {
  Summary: Disclosure.Summary
});

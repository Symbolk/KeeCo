import { createElement, forwardRef, type HTMLAttributes } from 'react';

type EditableTextProps = Omit<
  HTMLAttributes<HTMLElement>,
  'contentEditable' | 'suppressContentEditableWarning'
> & { inline?: boolean; disabled?: boolean };

/** Native plaintext surface; document models, selection and input handling belong to the caller. */
export const EditableText = forwardRef<HTMLElement, EditableTextProps>(function EditableText(
  { inline = false, disabled = false, ...props },
  ref
) {
  return createElement(inline ? 'span' : 'div', {
    ...props,
    ref,
    contentEditable: disabled ? false : 'plaintext-only',
    suppressContentEditableWarning: true
  });
});

/** Protect an inline attachment from its surrounding editable surface. */
export const NonEditableInline = forwardRef<
  HTMLSpanElement,
  Omit<HTMLAttributes<HTMLSpanElement>, 'contentEditable'>
>(function NonEditableInline(props, ref) {
  return <span {...props} ref={ref} contentEditable={false} />;
});

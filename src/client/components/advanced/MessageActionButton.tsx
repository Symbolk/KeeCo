import { forwardRef } from 'react';
import { IconButton, type ButtonProps } from '../basic';
import './MessageActionButton.css';

/** Compact reply actions retain their glyphs, feedback and keyboard focus. */
export const MessageActionButton = forwardRef<
  HTMLButtonElement | HTMLAnchorElement,
  ButtonProps & { 'aria-label': string }
>(function MessageActionButton({ children, className, ...props }, ref) {
  return (
    <IconButton
      {...props}
      ref={ref}
      label={props['aria-label']}
      size="small"
      className={['keeco-message-action', className].filter(Boolean).join(' ')}
      icon={<span className="keeco-message-action-glyph">{children}</span>}
    />
  );
});

import { forwardRef, type HTMLAttributes, type PropsWithChildren } from 'react';
import './EditorActionBar.css';

/** Hosts choose a toolbar row or on-demand actions without duplicating controls. */
export const EditorActionBar = forwardRef<
  HTMLDivElement,
  HTMLAttributes<HTMLDivElement> & { floating?: boolean }
>(function EditorActionBar({ className, floating = false, ...props }, ref) {
  return (
    <div
      {...props}
      ref={ref}
      role="toolbar"
      data-floating={floating}
      className={['keeco-editor-action-bar', className].filter(Boolean).join(' ')}
    />
  );
});

export function EditorActionGroup({
  children,
  priority = 'primary'
}: PropsWithChildren<{ priority?: 'primary' | 'secondary' }>) {
  return (
    <span className="keeco-editor-action-group" data-priority={priority}>
      {children}
    </span>
  );
}

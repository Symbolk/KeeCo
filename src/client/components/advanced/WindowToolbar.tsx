import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
import { useDesktopWindow } from './DesktopWindowContext';
import './WindowToolbar.css';

/** Relocate application navigation/actions into window chrome, preserving standalone and widget layouts. */
export function WindowToolbar({
  children,
  className = '',
  disabled = false,
  as: Tag = 'div',
  ...props
}: {
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  as?: 'div' | 'header';
  'aria-label'?: string;
}) {
  const window = useDesktopWindow();
  const embedded = window?.embedded && !disabled;
  const toolbar = (
    <Tag {...props} className={`${className}${embedded ? ' window-toolbar' : ''}`}>
      {children}
    </Tag>
  );
  return embedded
    ? window.titlebarElement
      ? createPortal(toolbar, window.titlebarElement)
      : null
    : toolbar;
}

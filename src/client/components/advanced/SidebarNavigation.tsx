import { forwardRef, type HTMLAttributes } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { Button, type ButtonProps } from '../basic';
import './SidebarNavigation.css';

/** Compact navigation keeps neutral labels distinct from primary form actions. */
export const SidebarLink = forwardRef<
  HTMLAnchorElement,
  LinkProps & {
    kind?: 'entry' | 'project' | 'shortcut' | 'icon';
  }
>(function SidebarLink({ kind = 'entry', className, ...props }, ref) {
  return (
    <Link
      {...props}
      ref={ref}
      className={['keeco-sidebar-link', `keeco-sidebar-link--${kind}`, className]
        .filter(Boolean)
        .join(' ')}
    />
  );
});

export const SidebarIconButton = forwardRef<
  HTMLButtonElement | HTMLAnchorElement,
  ButtonProps & { reveal?: boolean }
>(function SidebarIconButton({ reveal, className, ...props }, ref) {
  return (
    <Button
      {...props}
      ref={ref}
      type="text"
      className={['keeco-sidebar-icon', reveal && 'keeco-sidebar-reveal', className]
        .filter(Boolean)
        .join(' ')}
    />
  );
});

export function SidebarSectionButton({ className, ...props }: ButtonProps) {
  return (
    <Button
      {...props}
      type="text"
      className={['keeco-sidebar-section', className].filter(Boolean).join(' ')}
    />
  );
}

export const SidebarRow = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function SidebarRow({ className, ...props }, ref) {
    return (
      <div
        {...props}
        ref={ref}
        className={['keeco-sidebar-row', className].filter(Boolean).join(' ')}
      />
    );
  }
);

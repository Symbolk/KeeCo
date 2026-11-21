import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Popover } from '@keeco/components/basic';
import { SidebarMenuButton } from '@keeco/components/advanced/SidebarNavigation';
import { useCompactViewport } from '../../shared/hooks/useCompactViewport';

function menuItems(menu: HTMLElement) {
  return [
    ...menu.querySelectorAll<HTMLElement>(
      '[role="menuitem"]:not(:disabled):not([aria-disabled="true"])'
    )
  ].filter((item) => item.closest('[role="menu"]') === menu);
}

export function moveAccountMenuFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  event.stopPropagation();
  const items = menuItems(event.currentTarget);
  if (!items.length) return;
  const index = items.indexOf(document.activeElement as HTMLElement);
  const next = event.key === 'ArrowDown' ? index + 1 : (index < 0 ? 0 : index) - 1;
  items.at((next + items.length) % items.length)?.focus();
}

export function AccountSubmenu({
  label,
  icon,
  open,
  onOpenChange,
  children
}: {
  label: string;
  icon: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const compact = useCompactViewport();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const enterWithKeyboard = useRef(false);
  function focusPanel(node: HTMLElement) {
    (menuItems(node)[0] ?? node).focus();
    enterWithKeyboard.current = false;
  }
  function back(event: KeyboardEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    trigger.current?.focus();
    onOpenChange(false);
  }
  const button = (
    <SidebarMenuButton
      ref={trigger}
      role="menuitem"
      aria-haspopup="menu"
      aria-expanded={open}
      aria-controls={open ? id : undefined}
      onClick={() => onOpenChange(compact ? !open : true)}
      onKeyDown={(event) => {
        if (['ArrowRight', 'Enter', ' '].includes(event.key)) {
          event.preventDefault();
          event.stopPropagation();
          enterWithKeyboard.current = true;
          onOpenChange(true);
          if (open && panel.current) focusPanel(panel.current);
        } else if (open && (event.key === 'Escape' || event.key === 'ArrowLeft')) {
          back(event);
        }
      }}
    >
      {icon}
      <span>{label}</span>
      <ChevronRight className="workspace-submenu-chevron" size={16} aria-hidden />
    </SidebarMenuButton>
  );
  const content = (
    <div
      id={id}
      ref={(node) => {
        panel.current = node;
        if (node && enterWithKeyboard.current) focusPanel(node);
      }}
      className="workspace-account-submenu"
      role="menu"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === 'Escape' || event.key === 'ArrowLeft') back(event);
        else moveAccountMenuFocus(event);
      }}
    >
      {open && children}
    </div>
  );
  return (
    <div
      className="workspace-submenu-branch"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          onOpenChange(false);
      }}
    >
      {compact ? (
        <>
          {button}
          {open && content}
        </>
      ) : (
        <Popover
          open={open}
          onOpenChange={onOpenChange}
          trigger="hover"
          placement="rightTop"
          align={{ offset: [6, 0], overflow: { adjustX: true, adjustY: true, shiftY: true } }}
          mouseLeaveDelay={0.18}
          arrow={false}
          destroyOnHidden
          getPopupContainer={(node) => node.parentElement!}
          content={content}
        >
          {button}
        </Popover>
      )}
    </div>
  );
}

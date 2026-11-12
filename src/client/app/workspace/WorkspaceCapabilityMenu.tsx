import { Badge, Popover } from '@keeco/components/basic';
import { SidebarRailButton } from '@keeco/components/advanced/SidebarNavigation';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Sparkles } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { storeCategories, storeCategory } from '../pages/appStoreNavigation';
import { capabilitySections } from './capabilitySections';
import './WorkspaceCapabilityMenu.css';

export function WorkspaceCapabilityMenu({
  active,
  updateCount = 0
}: {
  active: boolean;
  updateCount?: number;
}) {
  useInterfaceLanguage();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const restoringFocus = useRef(false);
  const focusFirst = useRef(false);
  const id = useId();
  const category = storeCategory(location.pathname, new URLSearchParams(location.search));
  const current = storeCategories.find((entry) => entry.key === category)?.path ?? 'all';
  useEffect(() => setOpen(false), [location.pathname, location.search]);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !menu.current?.contains(event.target) &&
        !trigger.current?.contains(event.target)
      )
        setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);
  useEffect(() => {
    if (!open || !focusFirst.current) return;
    const timer = window.setTimeout(() => {
      menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
      focusFirst.current = false;
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open]);
  const closeAndFocus = () => {
    setOpen(false);
    restoringFocus.current = true;
    trigger.current?.focus();
    restoringFocus.current = false;
  };
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      trigger="hover"
      placement="rightTop"
      arrow={false}
      /* Match the collapsed console menu (rc-menu subMenuOpenDelay/closeDelay
         defaults) so the rail hover menu opens as promptly as console submenus. */
      mouseEnterDelay={0.1}
      mouseLeaveDelay={0.1}
      content={
        <div
          ref={menu}
          id={id}
          role="menu"
          aria-label={interfaceCopy('能力分类')}
          className="workspace-capability-menu"
          onBlur={(event) => {
            if (
              !event.currentTarget.contains(event.relatedTarget) &&
              event.relatedTarget !== trigger.current
            )
              setOpen(false);
          }}
          onKeyDown={(event) => {
            const items = [
              ...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')
            ];
            const index = items.indexOf(document.activeElement as HTMLElement);
            if (event.key === 'Escape' || event.key === 'ArrowLeft') {
              event.preventDefault();
              event.stopPropagation();
              closeAndFocus();
            } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
              event.preventDefault();
              const next =
                event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? items.length - 1
                    : (index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
              items[next]?.focus();
            }
          }}
        >
          {capabilitySections([]).map(({ value, label, icon: Icon }) => (
            <Link
              key={value}
              to={
                value === 'all'
                  ? '/market?category=all'
                  : location.pathname === `/market/${value}`
                    ? location
                    : `/market/${value}`
              }
              role="menuitem"
              aria-current={active && current === value ? 'page' : undefined}
              onClick={() => setOpen(false)}
            >
              <Icon size={18} aria-hidden />
              <span>{label}</span>
            </Link>
          ))}
        </div>
      }
    >
      <SidebarRailButton
        ref={trigger}
        aria-label={interfaceCopy('能力')}
        aria-current={active ? 'page' : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(true)}
        onFocus={() => {
          if (!restoringFocus.current) setOpen(true);
        }}
        onBlur={(event) => {
          if (!menu.current?.contains(event.relatedTarget)) setOpen(false);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            setOpen(false);
          } else if (['ArrowRight', 'ArrowDown', 'Enter', ' '].includes(event.key)) {
            event.preventDefault();
            if (open) menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
            else {
              focusFirst.current = true;
              setOpen(true);
            }
          }
        }}
      >
        <Badge
          count={updateCount}
          size="small"
          title={
            updateCount ? interfaceCopy('{{v0}} 个应用可更新', { v0: updateCount }) : undefined
          }
        >
          <Sparkles size={22} aria-hidden />
        </Badge>
        <span>{interfaceCopy('能力')}</span>
      </SidebarRailButton>
    </Popover>
  );
}

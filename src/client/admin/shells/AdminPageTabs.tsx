import { ManagementShellButton as Button } from '@keeco/components/advanced/ManagementShellButton';
import { useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Dropdown } from '@keeco/components/basic';
import { ChevronDown } from 'lucide-react';
import {
  EditorTab,
  EditorTabHeader,
  EditorTabList
} from '@keeco/components/advanced/EditorTabStrip';

interface PageTab {
  key: string;
  menuKey: string;
  href: string;
  detail?: string;
}

export function AdminPageTabs({
  activeKey,
  labels,
  detail,
  onListLocationsChange,
  homeHref = '/'
}: {
  activeKey: string;
  labels: Map<string, string>;
  detail?: string;
  onListLocationsChange?: (locations: ReadonlyMap<string, string>) => void;
  homeHref?: string;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const list = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const href = location.pathname + location.search + location.hash;
  const key = JSON.stringify([activeKey, detail ?? location.pathname]);
  const [tabs, setTabs] = useState<PageTab[]>([]);
  useLayoutEffect(() => {
    onListLocationsChange?.(
      new Map(tabs.filter((tab) => !tab.detail).map((tab) => [tab.menuKey, tab.href]))
    );
  }, [tabs, onListLocationsChange]);
  useLayoutEffect(() => {
    setTabs((previous) => {
      const tab = { key, menuKey: activeKey, href, detail };
      const existing = previous.find((item) => item.key === key);
      if (!existing) return [...previous, tab];
      if (existing.href === href && existing.menuKey === activeKey) return previous;
      return previous.map((item) => (item.key === key ? tab : item));
    });
  }, [key, activeKey, href, detail]);
  const visible = tabs.filter((tab) => labels.has(tab.menuKey));
  useLayoutEffect(() => {
    list.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    if (restoreFocus.current) {
      const selected = list.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
      if (selected) {
        restoreFocus.current = false;
        selected.focus();
      }
    }
  }, [key, tabs]);
  const currentIndex = visible.findIndex((tab) => tab.key === key);
  function closeTabs(targets: PageTab[]) {
    if (!targets.length) return;
    const removed = new Set(targets.map((tab) => tab.key));
    const remaining = visible.filter((tab) => !removed.has(tab.key));
    restoreFocus.current = true;
    if (removed.has(key)) {
      const previous = visible
        .slice(0, currentIndex)
        .reverse()
        .find((tab) => !removed.has(tab.key));
      navigate(previous?.href ?? remaining[0]?.href ?? homeHref);
    }
    // Keep a single home tab when "close all" is invoked from home, where the
    // location does not change and the registration effect would not run again.
    setTabs(
      remaining.length
        ? remaining
        : [
            {
              key: JSON.stringify(['overview', homeHref.split('?')[0]]),
              menuKey: 'overview',
              href: homeHref
            }
          ]
    );
  }
  return (
    <EditorTabHeader role="presentation" className="admin-page-tabs" variant="management">
      <EditorTabList ref={list} aria-label="已打开的管理页面">
        {visible.map((tab, index) => (
          <EditorTab
            key={tab.key}
            selected={tab.key === key}
            title={tab.detail ?? labels.get(tab.menuKey)!}
            tabProps={{
              tabIndex: tab.key === key ? 0 : -1,
              onClick: () => navigate(tab.href),
              onKeyDown: (event) => {
                const next =
                  event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? visible.length - 1
                      : event.key === 'ArrowRight'
                        ? (index + 1) % visible.length
                        : event.key === 'ArrowLeft'
                          ? (index + visible.length - 1) % visible.length
                          : undefined;
                if (event.key === 'Delete' && visible.length > 1) {
                  event.preventDefault();
                  closeTabs([tab]);
                  return;
                }
                if (next === undefined) return;
                event.preventDefault();
                list.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
                navigate(visible[next]!.href);
              }
            }}
            onClose={visible.length > 1 ? () => closeTabs([tab]) : undefined}
          />
        ))}
      </EditorTabList>
      <Dropdown
        trigger={['click']}
        menu={{
          items: [
            {
              key: 'current',
              label: '关闭当前',
              disabled: visible.length < 2,
              onClick: () => closeTabs(visible.filter((tab) => tab.key === key))
            },
            {
              key: 'others',
              label: '关闭其他',
              disabled: visible.length < 2,
              onClick: () => closeTabs(visible.filter((tab) => tab.key !== key))
            },
            {
              key: 'left',
              label: '关闭左侧',
              disabled: currentIndex <= 0,
              onClick: () => closeTabs(visible.slice(0, currentIndex))
            },
            {
              key: 'right',
              label: '关闭右侧',
              disabled: currentIndex < 0 || currentIndex >= visible.length - 1,
              onClick: () => closeTabs(visible.slice(currentIndex + 1))
            },
            { type: 'divider' },
            {
              key: 'all',
              label: '关闭全部',
              disabled: visible.length === 1 && href === homeHref,
              onClick: () => closeTabs(visible)
            }
          ]
        }}
      >
        <Button htmlType="button" className="admin-page-tab-actions">
          标签页操作
          <ChevronDown size={14} aria-hidden />
        </Button>
      </Dropdown>
    </EditorTabHeader>
  );
}

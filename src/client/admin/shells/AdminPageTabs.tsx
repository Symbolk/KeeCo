import { useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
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
  detail
}: {
  activeKey: string;
  labels: Map<string, string>;
  detail?: string;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const list = useRef<HTMLDivElement>(null);
  const href = location.pathname + location.search + location.hash;
  const key = JSON.stringify([activeKey, detail ?? location.pathname]);
  const [tabs, setTabs] = useState<PageTab[]>([]);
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
  }, [key, tabs]);
  function close(tab: PageTab, index: number) {
    if (tab.key === key) navigate(visible[index - 1]?.href ?? visible[index + 1]!.href);
    setTabs((previous) => previous.filter((item) => item.key !== tab.key));
  }
  return (
    <EditorTabHeader role="presentation" className="admin-page-tabs">
      <EditorTabList ref={list} aria-label="已打开的管理页面">
        {visible.map((tab, index) => (
          <EditorTab
            key={tab.key}
            selected={tab.key === key}
            title={tab.detail ?? labels.get(tab.menuKey)!}
            tabProps={{
              onClick: () => navigate(tab.href),
              onKeyDown: (event) => {
                const next =
                  event.key === 'ArrowRight'
                    ? (index + 1) % visible.length
                    : event.key === 'ArrowLeft'
                      ? (index + visible.length - 1) % visible.length
                      : undefined;
                if (next === undefined) return;
                event.preventDefault();
                list.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
                navigate(visible[next]!.href);
              }
            }}
            onClose={visible.length > 1 ? () => close(tab, index) : undefined}
          />
        ))}
      </EditorTabList>
    </EditorTabHeader>
  );
}

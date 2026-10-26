import { createContext, useContext, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { UnifiedSearchInput } from '../basic/UnifiedSearchInput';
import './SettingsLayout.css';

export interface SettingsNavigationItem {
  id: string;
  label: string;
  href: string;
  icon: ReactNode;
  keywords?: string;
}

export interface SettingsNavigationGroup {
  label: string;
  items: SettingsNavigationItem[];
}

const SettingsLayoutContext = createContext(false);
export const useSettingsLayout = () => useContext(SettingsLayoutContext);

/** Shared page frame for settings, including full resource-management surfaces. */
export function SettingsLayout({
  title,
  groups,
  activeId,
  searchLabel,
  emptyLabel,
  navigationLabel,
  toolbarRef,
  workspace = false,
  children
}: {
  title: string;
  groups: SettingsNavigationGroup[];
  activeId: string;
  searchLabel: string;
  emptyLabel: string;
  navigationLabel: string;
  toolbarRef: (element: HTMLDivElement | null) => void;
  workspace?: boolean;
  children: ReactNode;
}) {
  const [query, setQuery] = useState('');
  const active = groups.flatMap((group) => group.items).find((item) => item.id === activeId);
  const keyword = query.trim().toLocaleLowerCase();
  const visible = groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) =>
        `${group.label} ${item.label} ${item.keywords ?? ''}`.toLocaleLowerCase().includes(keyword)
      )
    }))
    .filter((group) => group.items.length > 0);

  return (
    <SettingsLayoutContext.Provider value>
      <div className={`settings-layout${workspace ? ' settings-layout-workspace' : ''}`}>
        <aside className="settings-layout-sidebar" aria-label={title}>
          <UnifiedSearchInput
            type="search"
            value={query}
            onChange={setQuery}
            aria-label={searchLabel}
            placeholder={searchLabel}
          />
          <nav aria-label={navigationLabel}>
            {visible.map((group) => (
              <section className="settings-layout-group" key={group.label} aria-label={group.label}>
                <h2>{group.label}</h2>
                {group.items.map((item) => (
                  <Link
                    key={item.id}
                    to={item.href}
                    aria-current={item.id === activeId ? 'page' : undefined}
                  >
                    <span aria-hidden="true">{item.icon}</span>
                    <span className="settings-layout-nav-label">{item.label}</span>
                  </Link>
                ))}
              </section>
            ))}
            {!visible.length && <p role="status">{emptyLabel}</p>}
          </nav>
        </aside>
        <section className="settings-layout-panel" aria-label={active?.label ?? title}>
          <div className="settings-layout-panel-inner">
            <header className="settings-layout-heading">
              <h1>{active?.label ?? title}</h1>
              <div className="settings-layout-toolbar" ref={toolbarRef} />
            </header>
            <div className="settings-layout-content">{children}</div>
          </div>
        </section>
      </div>
    </SettingsLayoutContext.Provider>
  );
}

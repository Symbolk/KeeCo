import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Select } from '../basic';
import { useCompactViewport } from '@keeco/shared/hooks/useCompactViewport';
import { UnifiedSearchInput } from '../basic/UnifiedSearchInput';
import { PageHeader } from './PageSkeletons';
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
  panelTitle,
  groups,
  activeId,
  searchLabel,
  emptyLabel,
  navigationLabel,
  sidebar,
  toolbarRef,
  workspace = false,
  hideHeading = false,
  mobileDirectory = false,
  children
}: {
  title: string;
  panelTitle?: string;
  groups: SettingsNavigationGroup[];
  activeId: string;
  searchLabel: string;
  emptyLabel: string;
  navigationLabel: string;
  sidebar?: { id: string; open: boolean } | undefined;
  toolbarRef: (element: HTMLDivElement | null) => void;
  workspace?: boolean;
  hideHeading?: boolean;
  mobileDirectory?: boolean;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const compact = useCompactViewport();
  const sidebarCollapsed = !compact && sidebar?.open === false;
  const [query, setQuery] = useState('');
  const items = groups.flatMap((group) => group.items);
  const compactNavigation = items.length <= 5;
  const active = items.find((item) => item.id === activeId);
  const heading = panelTitle ?? active?.label ?? title;
  const keyword = query.trim().toLocaleLowerCase();
  const visible = groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) =>
        `${group.label} ${item.label} ${item.keywords ?? ''}`.toLocaleLowerCase().includes(keyword)
      )
    }))
    .filter((group) => group.items.length > 0);
  const navigationGroups = compact && compactNavigation ? groups : visible;

  return (
    <SettingsLayoutContext.Provider value>
      <div
        className={`settings-layout${workspace ? ' settings-layout-workspace' : ''}`}
        data-compact-navigation={compactNavigation ? 'bottom' : 'select'}
        data-mobile-directory={mobileDirectory || undefined}
        data-sidebar-collapsed={sidebarCollapsed || undefined}
      >
        {!compactNavigation && (
          <div className="settings-layout-mobile-picker">
            <Select
              aria-label={navigationLabel}
              value={active?.id}
              placeholder={navigationLabel}
              showSearch={{ optionFilterProp: 'label' }}
              options={groups.map((group) => ({
                label: group.label,
                options: group.items.map((item) => ({ value: item.id, label: item.label }))
              }))}
              onChange={(id) => {
                const destination = items.find((item) => item.id === id);
                if (destination) void navigate(destination.href);
              }}
            />
          </div>
        )}
        <aside
          className="settings-layout-sidebar"
          id={sidebar?.id}
          hidden={sidebarCollapsed}
          aria-label={title}
        >
          <UnifiedSearchInput
            type="search"
            value={query}
            onChange={setQuery}
            aria-label={searchLabel}
            placeholder={searchLabel}
          />
          <nav aria-label={navigationLabel}>
            {navigationGroups.map((group) => (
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
            {!navigationGroups.length && (
              <StatusNotice as="p" tone="neutral" role="status">
                {emptyLabel}
              </StatusNotice>
            )}
          </nav>
        </aside>
        <section className="settings-layout-panel" aria-label={heading}>
          <div className="settings-layout-panel-inner">
            <PageHeader
              className="settings-layout-heading"
              title={!hideHeading && !(compact && mobileDirectory) && heading}
              actions={<div className="settings-layout-toolbar" ref={toolbarRef} />}
            />
            <div className="settings-layout-content">{children}</div>
          </div>
        </section>
      </div>
    </SettingsLayoutContext.Provider>
  );
}

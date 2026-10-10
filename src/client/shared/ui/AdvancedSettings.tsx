import { WindowToolbar } from '../workspace/WindowToolbar';
import { useDesktopWindow } from '../workspace/DesktopWindowContext';
import { useEffect, useId, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './AdvancedSettings.css';

export interface AdvancedSettingsSection {
  id: string;
  label: string;
  description?: string;
  icon?: ReactNode;
  keywords?: string[];
  /** Use when the section content provides its own heading. */
  hideSectionTitle?: boolean;
  content: ReactNode;
}

export interface AdvancedSettingsProps {
  title?: string;
  navTitle?: string;
  navDescription?: string;
  sections: AdvancedSettingsSection[];
  activeSection?: string;
  defaultSection?: string;
  onSectionChange?: (id: string) => void;
  searchPlaceholder?: string;
  searchLabel?: string;
  navLabel?: string;
  closeLabel?: string;
  emptyLabel?: string;
  onClose?: () => void;
  variant?: 'page' | 'dialog';
  showSectionTitle?: boolean;
  className?: string;
  navHost?: HTMLElement | null;
}

export function AdvancedSettings({
  title = '设置',
  navTitle,
  navDescription,
  sections,
  activeSection,
  defaultSection,
  onSectionChange,
  searchPlaceholder = '搜索设置',
  searchLabel = '搜索设置',
  navLabel = '设置分类',
  closeLabel = '关闭设置',
  emptyLabel = '没有匹配的设置项',
  onClose,
  variant = 'page',
  showSectionTitle = true,
  className = '',
  navHost
}: AdvancedSettingsProps) {
  const embedded = useDesktopWindow()?.embedded && variant === 'page';
  const searchId = useId();
  const [query, setQuery] = useState('');
  const [uncontrolledSection, setUncontrolledSection] = useState(
    defaultSection ?? sections[0]?.id ?? ''
  );
  const selectedId = activeSection ?? uncontrolledSection;
  const visibleSections = useMemo(
    () => sections.filter((section) => sectionMatches(section, query)),
    [query, sections]
  );
  const resolvedId = visibleSections.some((section) => section.id === selectedId)
    ? selectedId
    : (visibleSections[0]?.id ?? '');
  const active = sections.find((section) => section.id === resolvedId) ?? visibleSections[0];

  useEffect(() => {
    if (activeSection !== undefined || !defaultSection) return;
    setUncontrolledSection(defaultSection);
  }, [activeSection, defaultSection]);

  function selectSection(id: string) {
    if (activeSection === undefined) setUncontrolledSection(id);
    onSectionChange?.(id);
  }

  function onNavKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (visibleSections.length === 0) return;
    event.preventDefault();
    const index = Math.max(
      0,
      visibleSections.findIndex((section) => section.id === resolvedId)
    );
    const nextIndex =
      event.key === 'ArrowDown'
        ? (index + 1) % visibleSections.length
        : (index - 1 + visibleSections.length) % visibleSections.length;
    selectSection(visibleSections[nextIndex].id);
  }

  const hosted = navHost !== undefined;
  const nav = (
    <aside className="tlaic-advanced-settings-nav">
      {onClose ? (
        <button
          type="button"
          className="tlaic-advanced-settings-close"
          aria-label={closeLabel}
          onClick={onClose}
        >
          <CloseIcon />
        </button>
      ) : null}
      {navTitle && !embedded ? (
        <div className="tlaic-advanced-settings-nav-intro">
          <strong>{navTitle}</strong>
          {navDescription ? <span>{navDescription}</span> : null}
        </div>
      ) : null}
      <label className="tlaic-advanced-settings-search" htmlFor={searchId}>
        <SearchIcon />
        <input
          id={searchId}
          type="search"
          value={query}
          placeholder={searchPlaceholder}
          aria-label={searchLabel}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <nav aria-label={navLabel} onKeyDown={onNavKeyDown}>
        {visibleSections.map((section) => (
          <button
            key={section.id}
            type="button"
            aria-current={section.id === resolvedId ? 'page' : undefined}
            onClick={() => selectSection(section.id)}
          >
            {section.icon ? <span aria-hidden="true">{section.icon}</span> : null}
            <span>{section.label}</span>
          </button>
        ))}
      </nav>
    </aside>
  );

  return (
    <div
      className={`tlaic-advanced-settings tlaic-advanced-settings-${variant}${
        hosted ? ' tlaic-advanced-settings-hosted-nav' : ''
      }${className ? ` ${className}` : ''}`}
    >
      {hosted && navHost ? createPortal(nav, navHost) : hosted ? null : nav}
      <section className="tlaic-advanced-settings-panel" aria-label={active?.label ?? title}>
        {active ? (
          <>
            {showSectionTitle && !active.hideSectionTitle && !embedded ? (
              <WindowToolbar
                as="header"
                disabled={variant !== 'page'}
                className="settings-window-toolbar"
              >
                {active.icon ? (
                  <span className="tlaic-advanced-settings-panel-icon" aria-hidden="true">
                    {active.icon}
                  </span>
                ) : null}
                <div>
                  <h2>{active.label}</h2>
                  {!embedded && active.description ? <p>{active.description}</p> : null}
                </div>
              </WindowToolbar>
            ) : null}
            {active.content}
          </>
        ) : (
          <p className="tlaic-advanced-settings-empty">{emptyLabel}</p>
        )}
      </section>
    </div>
  );
}

export function SettingsSectionPanel({
  title,
  description,
  children,
  className = ''
}: {
  title?: string;
  description?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`tlaic-settings-section-panel${className ? ` ${className}` : ''}`}>
      {title || description ? (
        <header>
          {title ? <h3>{title}</h3> : null}
          {description ? <p>{description}</p> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}

function sectionMatches(section: AdvancedSettingsSection, rawQuery: string) {
  const query = rawQuery.trim().toLocaleLowerCase('zh-CN');
  if (!query) return true;
  const haystack = [section.label, section.id, ...(section.keywords ?? [])]
    .join(' ')
    .toLocaleLowerCase('zh-CN');
  return haystack.includes(query);
}

function SearchIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
      <path d="M20 20l-3.4-3.4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

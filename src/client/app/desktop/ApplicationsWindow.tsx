import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button, ContentState, IconButton } from '@keeco/components/basic';
import { useManagementScopes } from '../../shared/auth/useManagementScopes';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useAuth } from '@keeco/shared/auth';
import { hasManagementSurface } from '../../shared/auth/productSurface';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { Pin, PinOff } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  accessibleEntryLocation,
  menuAccountKey,
  pageLocation,
  readMenuPreferences,
  togglePinnedApplication,
  type MenuPreferences
} from '../../shared/menu/preferences';
import { menuApplicationById, menuApplications, menuGroups } from '../../shared/menu/registry';
import { searchMenuGroups, type MenuSearchMatch } from '../../shared/menu/search';
import type {
  ApplicationPage,
  DesktopMenuApplication,
  MenuAccessContext
} from '../../shared/menu/types';
import {
  isPageAccessible,
  pagesForHost,
  visibleApplications,
  visiblePages
} from '../../shared/menu/visibility';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import {
  ApplicationGlyph,
  desktopApplications,
  type DesktopApplication
} from '../workspace/applications';
import './ApplicationsWindow.css';

/**
 * “更多”桌面应用窗口（2026-09-30 设计方案 §2）：普通桌面应用窗口，直接
 * 展示常用（§9 固定）、工作应用与授权后的管理端大菜单分组；搜索时只列
 * 命中的应用/小菜单并标注来源路径。点击后按窗口语义导航（桌面宿主会
 * 打开/聚焦对应应用窗口）。
 */

interface LauncherEntry {
  application: DesktopApplication;
  /** 管理端注册表应用；工作应用为 undefined。 */
  registryId?: string;
  pages?: ApplicationPage[];
  /** 同名应用的作用域提示，不改变应用名称或窗口归属。 */
  scopeLabel?: string;
}

interface LauncherSection {
  id: string;
  name: string;
  entries: LauncherEntry[];
}

function toEntry(application: DesktopMenuApplication): LauncherEntry {
  return {
    application: {
      id: application.id,
      name: application.name,
      description: application.description,
      href: '',
      glyph: application.icon,
      scope: application.scope,
      pending:
        application.pages.length > 0 && application.pages.every((page) => page.pending === true)
    },
    registryId: application.id,
    pages: application.pages
  };
}

export default function ApplicationsWindow() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const navigate = useNavigate();
  const { user } = useAuth();
  const management = useManagementScopes(user);
  const windowContext = useDesktopWindow();
  const catalogPreview = windowContext?.catalogPreview === true;
  const [query, setQuery] = useState('');
  const [prefs, setPrefs] = useState<MenuPreferences>(() =>
    readMenuPreferences(menuAccountKey(user))
  );
  const [activeResult, setActiveResult] = useState(0);

  const accountKey = menuAccountKey(user);
  const accessContext: MenuAccessContext = {
    managementScopes: management.scopes,
    managementEnabled: hasManagementSurface(user),
    signedIn: Boolean(user),
    roles: user?.roles ?? [],
    tenantId: user?.tenantId
  };

  // 窗口在身份切换时会被桌面宿主整体重建，偏好按挂载时的账户读取即可。
  useEffect(() => {
    setPrefs(readMenuPreferences(accountKey));
  }, [accountKey]);

  const sections = useMemo<LauncherSection[]>(() => {
    const management = catalogPreview
      ? menuApplications
          .filter(
            (application) => application.scope === 'personal' || accessContext.managementEnabled
          )
          .map((application) => ({ ...application, pages: pagesForHost(application) }))
      : visibleApplications(menuApplications, accessContext).map((application) => ({
          ...application,
          pages: visiblePages(application, accessContext)
        }));
    const entryById = new Map<string, LauncherEntry>(
      desktopApplications.map((application) => [application.id, { application }])
    );
    for (const application of management) {
      const entry = toEntry(application);
      if (
        management.some((other) => other.id !== application.id && other.name === application.name)
      )
        entry.scopeLabel =
          application.scope === 'tenant' ? interfaceCopy('当前工作区') : interfaceCopy('全局');
      entryById.set(application.id, entry);
    }
    const entriesFor = (ids: string[]) =>
      ids.flatMap((id) => {
        const entry = entryById.get(id);
        return entry ? [entry] : [];
      });
    const grouped = menuGroups.map((group) => ({
      id: group.id,
      name: group.name,
      entries: entriesFor(group.applicationIds)
    }));
    // 固定区保持可用，但不抢占工作应用、个人中心的前两位。
    grouped.splice(2, 0, {
      id: 'pinned',
      name: interfaceCopy('常用'),
      entries: entriesFor(prefs.pinned)
    });
    return grouped.filter((section) => section.entries.length > 0);
    // accessContext 由 user 派生；prefs 是挂载/身份变化时的快照。
  }, [user, prefs, catalogPreview, management.scopes, interfaceLanguage]);

  const results = useMemo<MenuSearchMatch[]>(() => {
    const keyword = query.trim().toLocaleLowerCase();
    if (!keyword) return [];
    const localResults: MenuSearchMatch[] = sections
      .filter((section) => section.id !== 'pinned')
      .flatMap((section) =>
        section.entries
          .filter(
            ({ registryId, application }) =>
              !registryId &&
              `${application.name} ${application.description}`.toLocaleLowerCase().includes(keyword)
          )
          .map(({ application }) => ({
            key: `app:${application.id}`,
            kind: 'application' as const,
            applicationId: application.id,
            title: application.name,
            sourcePath: `${section.name} → ${application.name}`,
            pending: false
          }))
      );
    const searchable = sections
      .filter((section) => section.id !== 'pinned' && section.id !== 'group.work')
      .map((section) => ({
        group: { id: section.id, name: section.name },
        applications: section.entries
          .map((entry) => (entry.registryId ? menuApplicationById(entry.registryId) : undefined))
          .filter((item): item is DesktopMenuApplication => Boolean(item))
          .map((application) => ({
            ...application,
            pages: catalogPreview
              ? pagesForHost(application)
              : visiblePages(application, accessContext)
          }))
      }));
    return [...localResults, ...searchMenuGroups(searchable, query)];
  }, [query, sections, user, catalogPreview, management.scopes, interfaceLanguage]);

  useEffect(() => {
    setActiveResult(0);
  }, [query]);

  function togglePin(registryId: string) {
    setPrefs((current) => ({
      ...current,
      pinned: togglePinnedApplication(accountKey, registryId)
    }));
  }

  function openApplication(entry: LauncherEntry) {
    const { application, registryId } = entry;
    const to =
      registryId && catalogPreview
        ? pageLocation(menuApplicationById(registryId)!, entry.pages![0], user?.tenantId)
        : registryId
          ? accessibleEntryLocation(menuApplicationById(registryId)!, accessContext, {
              lastLocation: prefs.lastPages[registryId]
            })
          : application.href;
    if (!to) return;
    if (windowContext?.activateApplication) windowContext.activateApplication(application.id, to);
    else navigate(to);
  }

  function openResult(match: MenuSearchMatch) {
    const local = desktopApplications.find((application) => application.id === match.applicationId);
    if (local) {
      openApplication({ application: local });
      return;
    }
    const application = menuApplicationById(match.applicationId);
    if (!application) return;
    const page = match.pageId
      ? application.pages.find((item) => item.id === match.pageId)
      : undefined;
    if (
      match.pageId &&
      (!page || (!catalogPreview && !isPageAccessible(page, application, accessContext)))
    )
      return;
    const to = match.pageId
      ? pageLocation(
          application,
          application.pages.find((page) => page.id === match.pageId) ?? application.pages[0]!,
          catalogPreview ? user?.tenantId : undefined
        )
      : catalogPreview
        ? pageLocation(application, application.pages[0], user?.tenantId)
        : accessibleEntryLocation(application, accessContext, {
            lastLocation: prefs.lastPages[application.id]
          });
    if (!to) return;
    navigate(to);
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (!query || results.length === 0) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      openResult(results[Math.min(activeResult, results.length - 1)]!);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      setActiveResult((current) => (current + delta + results.length) % results.length);
    }
  }

  return (
    <div className="applications-window" onKeyDown={onKeyDown}>
      <div className="applications-window-search">
        <UnifiedSearchInput
          type="search"
          value={query}
          onChange={(value) => setQuery(value)}
          placeholder={interfaceCopy('搜索应用与菜单')}
          aria-label={interfaceCopy('搜索应用与菜单')}
        />
      </div>
      {management.error && (
        <ContentState
          title={interfaceCopy('暂时无法读取管理应用')}
          description={interfaceCopy('个人应用仍可使用，请重试读取管理授权。')}
          actions={
            <Button type="text" onClick={management.reload}>
              {interfaceCopy('重新读取授权')}
            </Button>
          }
        />
      )}
      {query ? (
        <div
          className="applications-window-results"
          role="listbox"
          aria-label={interfaceCopy('菜单搜索结果')}
        >
          {results.length === 0 && (
            <p className="applications-window-empty">{interfaceCopy('没有匹配的应用或菜单')}</p>
          )}
          {results.map((match, index) => (
            <ControlButton
              key={match.key}
              htmlType="button"
              role="option"
              aria-selected={index === activeResult}
              className={`applications-window-result${index === activeResult ? ' is-active' : ''}`}
              onClick={() => openResult(match)}
              onMouseEnter={() => setActiveResult(index)}
            >
              <span className="applications-window-result-title">
                {match.title}
                {match.pending && <em>{interfaceCopy('待接通')}</em>}
              </span>
              <small>{match.sourcePath}</small>
            </ControlButton>
          ))}
        </div>
      ) : (
        <div className="applications-window-groups">
          {sections.map((section) => (
            <section key={section.id} aria-label={section.name}>
              <h3>
                {section.name}
                <span>
                  {section.entries.length} {interfaceCopy(' 项')}
                </span>
              </h3>
              <div className="applications-window-grid">
                {section.entries.map((entry) => {
                  const pinned = Boolean(
                    entry.registryId && prefs.pinned.includes(entry.registryId)
                  );
                  const entryName = entry.scopeLabel
                    ? `${entry.application.name}（${entry.scopeLabel}）`
                    : entry.application.name;
                  return (
                    <div key={entry.application.id} className="applications-window-card-wrap">
                      <ControlButton
                        htmlType="button"
                        className="applications-window-card"
                        onClick={() => openApplication(entry)}
                        title={
                          entry.scopeLabel
                            ? `${entry.scopeLabel} · ${entry.application.description}`
                            : entry.application.description
                        }
                      >
                        <ApplicationGlyph application={entry.application} />
                        <span className="applications-window-card-text">
                          <strong>
                            <span>{entry.application.name}</span>
                            {entry.application.pending && <em>{interfaceCopy('待接通')}</em>}
                          </strong>
                          <small>
                            {entry.scopeLabel && `${entry.scopeLabel} · `}
                            {entry.application.description}
                          </small>
                        </span>
                      </ControlButton>
                      {entry.registryId && (
                        <IconButton
                          htmlType="button"
                          className="applications-window-pin"
                          aria-pressed={pinned}
                          label={
                            pinned
                              ? interfaceCopy('从常用区移除{{v0}}', { v0: entryName })
                              : interfaceCopy('固定{{v0}}到常用区', { v0: entryName })
                          }
                          title={pinned ? interfaceCopy('取消固定') : interfaceCopy('固定到常用')}
                          onClick={() => togglePin(entry.registryId!)}
                          size="small"
                          icon={pinned ? <PinOff size={13} /> : <Pin size={13} />}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

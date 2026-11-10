import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { BrandLoading, Drawer, PageErrorBoundary } from '@keeco/components/basic';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { useCompactViewport } from '../../shared/hooks/useCompactViewport';
import { buildAdminDocsHref, resolveAdminDocsHref } from '../docsNavigation';
import type { AdminNavigationGroupKey, AdminNavigationItemDefinition } from '../navigation';
import {
  AdminConsoleMenu,
  getAdminMenuLayout,
  findAdminMenuItem,
  findAdminMenuParent
} from './AdminConsoleMenu';
import { AdminConsoleHeader } from './AdminConsoleHeader';
import type { SidebarAccountMenu } from './SidebarAccountMenu';
import { AdminPageTabs } from './AdminPageTabs';
import './AdminConsoleLayout.css';

export interface AdminConsoleLayoutProps {
  surface: 'admin' | 'platform';
  activeKey: string;
  items: AdminNavigationItemDefinition[];
  rootLabel: string;
  ariaLabel: string;
  pageLabel: string;
  detailTitle?: string;
  excludedGroups?: AdminNavigationGroupKey[];
  returnLink?: {
    label: string;
    to: string;
  };
  account: {
    user: Parameters<typeof SidebarAccountMenu>[0]['user'];
    onLogout: () => void;
  };
  children: ReactNode;
}

export function AdminConsoleLayout({
  surface,
  activeKey,
  items,
  rootLabel,
  ariaLabel,
  pageLabel,
  detailTitle,
  excludedGroups = [],
  returnLink,
  account,
  children
}: AdminConsoleLayoutProps) {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const compact = useCompactViewport();
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [search, setSearch] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const visible = items.filter((item) => !excludedGroups.includes(item.group));
  const layout = getAdminMenuLayout(surface === 'platform' ? 'center' : 'tenant');
  const labels = new Map(
    visible.map((item) => {
      const text = t(item.i18nKey);
      return [
        item.key,
        findAdminMenuItem(layout, item.key)?.label ??
          (text === item.i18nKey ? item.fallbackLabel : text)
      ];
    })
  );
  const term = search.trim().toLowerCase();
  const matches = visible.filter(
    (item) =>
      !term ||
      [
        labels.get(item.key),
        findAdminMenuParent(layout, item.key)?.label,
        item.fallbackLabel,
        item.to
      ].some((value) => value?.toLowerCase().includes(term))
  );
  const active = visible.find((item) => item.key === activeKey);
  const docsHref =
    resolveAdminDocsHref(location.pathname, active) ??
    (active
      ? buildAdminDocsHref(active)
      : surface === 'platform'
        ? '/docs/platform/'
        : '/docs/admin/');
  const title = detailTitle ?? labels.get(activeKey) ?? pageLabel;
  const expanded = compact ? drawerOpen : !collapsed;
  useEffect(() => {
    const focusNavigation = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k') return;
      e.preventDefault();
      if (compact) setDrawerOpen(true);
      else setCollapsed(false);
      setFocusRequest((n) => n + 1);
    };
    window.addEventListener('keydown', focusNavigation);
    return () => window.removeEventListener('keydown', focusNavigation);
  }, [compact]);
  useEffect(() => {
    if (focusRequest) searchRef.current?.focus();
  }, [focusRequest]);
  function finishNavigation() {
    setSearch('');
    setDrawerOpen(false);
  }
  const navigation = (
    <nav className="console-navigation" aria-label={ariaLabel}>
      <div className="console-navigation-search">
        <UnifiedSearchInput
          value={search}
          onChange={setSearch}
          allowClear
          inputRef={searchRef}
          aria-label="搜索管理页面"
          placeholder="搜索管理页面"
          onPressEnter={() => {
            if (term && matches[0]) {
              navigate(matches[0].to);
              finishNavigation();
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setSearch('');
          }}
        />
      </div>
      <div className="console-menu-scroll">
        {matches.length ? (
          <AdminConsoleMenu
            collapsed={false}
            ariaLabel={ariaLabel}
            activeKey={activeKey}
            items={matches}
            searching={Boolean(term)}
            onNavigate={finishNavigation}
          />
        ) : (
          <p role="status">没有匹配的管理页面</p>
        )}
      </div>
    </nav>
  );
  return (
    <div
      className="admin-console-shell console-frame"
      data-sidebar={compact || collapsed ? 'hidden' : 'open'}
    >
      <AdminConsoleHeader
        rootLabel={rootLabel}
        surface={surface}
        account={account}
        returnLink={returnLink}
        docsHref={docsHref}
        overviewHref={visible.find((item) => item.key === 'overview')?.to ?? '/admin'}
        expanded={expanded}
        toggleNavigation={() => (compact ? setDrawerOpen(!drawerOpen) : setCollapsed(!collapsed))}
      />

      {!compact && !collapsed && <aside className="console-sidebar">{navigation}</aside>}
      {compact && (
        <Drawer
          placement="left"
          title={ariaLabel}
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          afterOpenChange={(open) => {
            if (open) searchRef.current?.focus();
          }}
          overlaySize="compact"
        >
          {navigation}
        </Drawer>
      )}
      <section className="console-workspace" aria-label="管理工作区">
        <AdminPageTabs
          key={JSON.stringify([
            surface,
            account.user?.accountId,
            new URLSearchParams(location.search).get('tid') ?? account.user?.tenantId
          ])}
          activeKey={activeKey}
          labels={labels}
          detail={detailTitle}
        />
        <main aria-label={title} className="console-page-scroll" key={location.pathname}>
          <div className="admin-pro-layout-content">
            <PageErrorBoundary pageLabel={title}>
              <Suspense fallback={<BrandLoading />}>{children}</Suspense>
            </PageErrorBoundary>
          </div>
        </main>
      </section>
    </div>
  );
}

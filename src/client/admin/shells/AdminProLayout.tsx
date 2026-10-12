import { ApplicationGlyph } from '@keeco/components/basic/ApplicationGlyph';
import { ProLayout, type MenuDataItem } from '@ant-design/pro-components';
import { AutoComplete, Breadcrumb, Button } from '@keeco/components/basic';
import { ArrowLeft, Search } from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type CSSProperties,
  type ReactNode
} from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { consoleAccessFromRoles, readLoginContexts } from '@keeco/shared/auth';
import { resolveBrandingAsset, useBranding } from '@keeco/shared/branding';
import { PageErrorBoundary } from '@keeco/components/basic';
import { buildAdminDocsHref, resolveAdminDocsHref } from '../docsNavigation';
import type { AdminNavigationGroupKey, AdminNavigationItemDefinition } from '../navigation';
import { adminNavigationGroups } from '../navigation';
import {
  findAdminMenuItem,
  findAdminMenuParent,
  getAdminMenuLayout,
  type DirectMenuNode,
  type MenuNode
} from './AdminConsoleMenu';
import { useAdminSitePreferences } from '../sitePreferences';
import { SidebarAccountMenu } from './SidebarAccountMenu';
import {
  createAdminProLayoutToken,
  PRO_LAYOUT_HEADER_HEIGHT,
  PRO_LAYOUT_SIDER_WIDTH
} from './proLayoutTheme';
import './AdminProLayout.css';

export interface AdminProLayoutProps {
  surface: 'admin' | 'platform';
  activeKey: string;
  items: AdminNavigationItemDefinition[];
  rootLabel: string;
  ariaLabel: string;
  pageLabel: string;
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

/**
 * Ant Design Pro–aligned shell (Vite + react-router, no Umi).
 * Visual target: preview.pro.ant.design mix + light sider/header.
 */
export function AdminProLayout({
  surface,
  activeKey,
  items,
  rootLabel,
  ariaLabel,
  pageLabel,
  excludedGroups = [],
  returnLink,
  account,
  children
}: AdminProLayoutProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { profile: branding } = useBranding();
  const { themePackageId, resolvedThemeMode } = useAdminSitePreferences();
  const [collapsed, setCollapsed] = useState(false);
  const searchInputRef = useRef<ComponentRef<typeof AutoComplete>>(null);
  const [searchValue, setSearchValue] = useState('');
  const proLayoutToken = useMemo(
    () => createAdminProLayoutToken(themePackageId, resolvedThemeMode),
    [resolvedThemeMode, themePackageId]
  );

  const visibleItems = useMemo(
    () => items.filter((item) => !excludedGroups.includes(item.group)),
    [excludedGroups, items]
  );
  const view = items[0]?.view ?? 'tenant';
  const menuLayout = getAdminMenuLayout(view);
  const activeItem = visibleItems.find((item) => item.key === activeKey);
  const activeMenuNode = findAdminMenuItem(menuLayout, activeKey);
  const activeParentMenu = findAdminMenuParent(menuLayout, activeKey);
  const activeParentMenuPath = activeParentMenu ? `/__menu/${activeParentMenu.key}` : undefined;
  const [openMenuKeys, setOpenMenuKeys] = useState<string[]>(() =>
    activeParentMenuPath ? [activeParentMenuPath] : []
  );
  const activeItemLabel = activeItem
    ? (activeMenuNode?.label ?? tFallback(t, activeItem.i18nKey, activeItem.fallbackLabel))
    : undefined;

  const route = useMemo(
    () => ({
      path: '/',
      routes: buildProMenuRoutes(menuLayout, visibleItems, t)
    }),
    [menuLayout, t, visibleItems]
  );

  const fallbackDocsItem =
    activeItem ?? visibleItems.find((item) => item.key === 'overview') ?? visibleItems[0];
  const docsHref =
    resolveAdminDocsHref(location.pathname, activeItem) ??
    (fallbackDocsItem
      ? buildAdminDocsHref(fallbackDocsItem)
      : surface === 'platform'
        ? '/docs/platform/'
        : '/docs/admin/');
  const consoleAccess = useMemo(
    () => consoleAccessFromRoles(account.user?.roles ?? []),
    [account.user?.roles]
  );
  const loginContextAccess = useMemo(() => {
    const contexts = readLoginContexts();
    return {
      admin: contexts.some((entry) => entry.surface === 'admin'),
      platform: contexts.some((entry) => entry.surface === 'platform')
    };
  }, [account.user?.id]);

  const searchItems = useMemo(
    () =>
      visibleItems.map((item) => {
        const group = adminNavigationGroups.find((navGroup) => navGroup.key === item.group);
        const label = tFallback(t, item.i18nKey, item.fallbackLabel);
        const groupLabel = group ? tFallback(t, group.i18nKey, group.label) : rootLabel;
        return {
          item,
          groupLabel,
          label,
          searchText: [label, groupLabel, rootLabel, item.key, item.to].join(' ').toLowerCase()
        };
      }),
    [rootLabel, t, visibleItems]
  );
  const normalizedSearch = searchValue.trim().toLowerCase();
  const filteredSearchItems = normalizedSearch
    ? searchItems.filter((entry) => entry.searchText.includes(normalizedSearch)).slice(0, 8)
    : [];
  const searchOptions = filteredSearchItems.map(({ groupLabel, item, label }) => {
    const Icon = item.icon;
    return {
      value: item.to,
      label: (
        <div className="admin-console-search-option">
          <ApplicationGlyph icon={Icon} size={16} />
          <span className="admin-console-search-option-label">{label}</span>
          <span className="admin-console-search-option-group">{groupLabel}</span>
        </div>
      )
    };
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
      if (event.key === 'Escape') {
        searchInputRef.current?.blur();
        setSearchValue('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!activeParentMenuPath) return;
    setOpenMenuKeys((current) =>
      current.includes(activeParentMenuPath) ? current : [...current, activeParentMenuPath]
    );
  }, [activeParentMenuPath]);

  const openSearchResult = (to: string) => {
    setSearchValue('');
    navigate(to);
  };

  const logoSrc = resolveBrandingAsset(branding, 'logo');
  const overviewPath = visibleItems.find((item) => item.key === 'overview')?.to;
  const breadcrumbItems = useMemo(() => {
    const items: Array<{
      title: ReactNode;
      menu?: {
        items: Array<{ key: string; icon: ReactNode; label: string }>;
        selectedKeys: string[];
        onClick: (info: { key: string }) => void;
      };
    }> = [
      {
        title: overviewPath ? (
          <Link to={overviewPath} className="admin-pro-breadcrumb-link">
            {rootLabel}
          </Link>
        ) : (
          rootLabel
        )
      }
    ];
    if (activeParentMenu) {
      items.push({
        title: activeParentMenu.label,
        menu: {
          items: activeParentMenu.children.flatMap((child) => {
            const target = visibleItems.find((item) => item.key === child.itemKey);
            if (!target) return [];
            const Icon = target.icon;
            return [
              {
                key: target.key,
                icon: <ApplicationGlyph icon={Icon} size={15} />,
                label: child.label ?? tFallback(t, target.i18nKey, target.fallbackLabel)
              }
            ];
          }),
          selectedKeys: activeKey ? [activeKey] : [],
          onClick: ({ key }: { key: string }) => {
            const target = visibleItems.find((item) => item.key === key);
            if (target) navigate(target.to);
          }
        }
      });
    }
    if (activeItemLabel) {
      items.push({ title: activeItemLabel });
    }
    return items;
  }, [
    activeItemLabel,
    activeKey,
    activeParentMenu,
    navigate,
    overviewPath,
    rootLabel,
    t,
    visibleItems
  ]);

  return (
    <div
      className={[
        'admin-pro-layout-root',
        'admin-console-shell',
        collapsed ? 'admin-pro-layout-root-collapsed' : ''
      ]
        .filter(Boolean)
        .join(' ')}
      data-pro-layout="mix"
      style={
        {
          '--admin-pro-header-height': `${PRO_LAYOUT_HEADER_HEIGHT}px`,
          '--admin-pro-sider-width': `${PRO_LAYOUT_SIDER_WIDTH}px`
        } as CSSProperties
      }
    >
      <ProLayout
        className="admin-pro-layout"
        layout="mix"
        navTheme="light"
        fixedHeader
        fixSiderbar
        collapsed={collapsed}
        onCollapse={setCollapsed}
        breakpoint={false}
        siderWidth={PRO_LAYOUT_SIDER_WIDTH}
        title={false}
        logo={
          <span className="admin-pro-layout-logo-slot" aria-hidden={false}>
            <img src={logoSrc} alt={branding.productName} className="admin-pro-layout-logo" />
          </span>
        }
        locale="zh-CN"
        location={{ pathname: location.pathname }}
        route={route}
        menu={{
          locale: false,
          type: 'sub',
          autoClose: false
        }}
        token={proLayoutToken}
        // `menuProps` is spread last inside Pro's BaseMenu, so never pass
        // `className` here: it would replace Pro's own `ant-pro-base-menu-*`
        // classes, and the collapsed rail would lose the rule that keeps the
        // icon visible inside antd's hidden `.ant-menu-title-content`.
        menuProps={{
          'aria-label': ariaLabel,
          openKeys: openMenuKeys,
          onOpenChange: setOpenMenuKeys,
          selectedKeys: activeItem ? [navigationPathname(activeItem.to)] : []
        }}
        menuItemRender={(item, dom) => {
          if (!item.path || item.children?.length) return dom;
          const target = visibleItems.find(
            (candidate) => navigationPathname(candidate.to) === item.path
          );
          return (
            <Link to={target?.to ?? item.path} onClick={() => setSearchValue('')}>
              {dom}
            </Link>
          );
        }}
        subMenuItemRender={(_, dom) => dom}
        // mix 布局下 logo/title 已在顶栏展示，侧栏再渲染会重复（红框问题）
        menuHeaderRender={false}
        onMenuHeaderClick={() => {
          if (overviewPath) navigate(overviewPath);
        }}
        // Breadcrumbs live in the header (mix + sider has no top-nav middle).
        breadcrumbRender={false}
        headerContentRender={() => (
          <div className="admin-pro-layout-header-content">
            {returnLink ? (
              <Button
                type="text"
                className="admin-console-return-link"
                aria-label={returnLink.label}
                icon={<ArrowLeft size={16} aria-hidden="true" />}
                onClick={() => navigate(returnLink.to)}
              >
                <span className="admin-console-return-link-label">{returnLink.label}</span>
              </Button>
            ) : null}
            {breadcrumbItems.length > 0 ? (
              <Breadcrumb className="admin-pro-header-breadcrumb" items={breadcrumbItems} />
            ) : null}
            {/* Right cluster: search | sites | docs | avatar. */}
            <div className="admin-pro-header-right">
              <div className="admin-pro-header-search-slot">
                <AutoComplete
                  ref={searchInputRef}
                  className="admin-console-search admin-pro-layout-search"
                  value={searchValue}
                  options={searchOptions}
                  onChange={setSearchValue}
                  onSelect={openSearchResult}
                  notFoundContent={normalizedSearch ? '无匹配结果' : null}
                  allowClear
                  aria-label="搜索菜单、资源"
                  placeholder="搜索菜单、资源..."
                  prefix={<Search size={15} aria-hidden="true" />}
                  suffixIcon={<span className="admin-pro-layout-search-kbd">⌘ K</span>}
                  onInputKeyDown={(event) => {
                    if (event.key !== 'Enter') return;
                    const firstResult = filteredSearchItems[0];
                    if (firstResult) openSearchResult(firstResult.item.to);
                  }}
                />
              </div>
              <SidebarAccountMenu
                user={account.user}
                onLogout={account.onLogout}
                surfaceNavigation={{
                  current: surface,
                  showAdmin: surface === 'admin' || consoleAccess.admin || loginContextAccess.admin,
                  showPlatform:
                    surface === 'platform' || consoleAccess.platform || loginContextAccess.platform,
                  docsHref
                }}
              />
            </div>
          </div>
        )}
        actionsRender={false}
        avatarProps={false}
        menuFooterRender={false}
        footerRender={false}
        pageTitleRender={false}
      >
        <div className="admin-pro-layout-content">
          <PageErrorBoundary pageLabel={pageLabel}>{children}</PageErrorBoundary>
        </div>
      </ProLayout>
    </div>
  );
}

function buildProMenuRoutes(
  layout: MenuNode[],
  items: AdminNavigationItemDefinition[],
  t: (key: string) => string
): MenuDataItem[] {
  return layout
    .map((node) => buildProMenuNode(node, items, t))
    .filter((item): item is MenuDataItem => item !== null);
}

function buildProMenuNode(
  node: MenuNode,
  items: AdminNavigationItemDefinition[],
  t: (key: string) => string
): MenuDataItem | null {
  if ('itemKey' in node) return buildProDirectItem(node, items, t);

  const children = node.children
    .map((child) => buildProDirectItem(child, items, t))
    .filter((item): item is MenuDataItem => item !== null);
  if (children.length === 0) return null;

  const Icon = node.icon;
  return {
    path: `/__menu/${node.key}`,
    name: node.label,
    icon: <ApplicationGlyph icon={Icon} size={16} />,
    children
  };
}

function buildProDirectItem(
  node: DirectMenuNode,
  items: AdminNavigationItemDefinition[],
  t: (key: string) => string
): MenuDataItem | null {
  const item = items.find((candidate) => candidate.key === node.itemKey);
  if (!item) return null;
  const Icon = item.icon;
  const name = node.label ?? tFallback(t, item.i18nKey, item.fallbackLabel);
  return {
    path: navigationPathname(item.to),
    name,
    icon: <ApplicationGlyph icon={Icon} size={16} />
  };
}

function navigationPathname(to: string) {
  return to.split(/[?#]/, 1)[0] ?? to;
}

function tFallback(t: (k: string) => string, key: string, fallback: string) {
  const value = t(key);
  return value === key ? fallback : value;
}

import { ApplicationGlyph } from '@keeco/components/basic/ApplicationGlyph';
import { Menu } from '@keeco/components/basic';
import type { MenuProps } from '@keeco/components/basic';
import {
  Bot,
  Boxes,
  Building2,
  WalletCards,
  Activity,
  ChevronDown,
  ChevronRight,
  Settings
} from 'lucide-react';
import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { rebaseAdminHref } from '../routing';
import type {
  AdminNavigationGroupKey,
  AdminNavigationItemDefinition,
  AdminNavigationView
} from '../navigation';

interface AdminConsoleMenuProps {
  activeKey: string;
  ariaLabel: string;
  collapsed: boolean;
  searching?: boolean;
  onNavigate?: () => void;
  excludedGroups?: AdminNavigationGroupKey[];
  items: AdminNavigationItemDefinition[];
}

export interface DirectMenuNode {
  itemKey: string;
  label?: string;
  icon?: ComponentType<{ size?: number; className?: string }>;
}

export interface SubMenuNode {
  key: string;
  label: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  children: Array<DirectMenuNode>;
}

export type MenuNode = DirectMenuNode | SubMenuNode;

const centerMenuLayout: MenuNode[] = [
  { itemKey: 'overview', label: '首页' },
  { itemKey: 'tenants', label: '企业' },
  {
    key: 'ai-resources',
    label: 'AI 资源供给',
    icon: Boxes,
    children: [{ itemKey: 'model-specs' }]
  },
  {
    key: 'operations',
    label: '运行与运维',
    icon: Activity,
    children: [
      'instances',
      'sandboxes',
      'capacity',
      'observability',
      'runtime-events',
      'risks'
    ].map((itemKey) => ({ itemKey }))
  },
  { itemKey: 'usage' },
  { itemKey: 'audit' },
  { itemKey: 'login-hosts' },
  { itemKey: 'branding' }
];

const tenantMenuLayout: MenuNode[] = [
  { itemKey: 'overview', label: '首页' },
  {
    key: 'models-and-providers',
    label: '模型与供应商',
    icon: Boxes,
    children: [
      { itemKey: 'endpoints', label: '供应商' },
      { itemKey: 'models', label: '模型' },
      { itemKey: 'speech-recognition', label: '语音识别' },
      { itemKey: 'gateway-security', label: '安全' },
      { itemKey: 'traces', label: '模型请求' }
    ]
  },
  { itemKey: 'tags', label: '标签', icon: Settings },
  {
    key: 'agent-apps',
    label: '智能体与应用',
    icon: Bot,
    children: [
      { itemKey: 'agent-center' },
      { itemKey: 'workflows' },
      { itemKey: 'agent-runtime-observability' },
      { itemKey: 'session-monitor', label: '会话监控' },
      { itemKey: 'plugins' },
      { itemKey: 'skills' },
      { itemKey: 'websearch' }
    ]
  },
  {
    key: 'organization',
    label: '组织与访问',
    icon: Building2,
    children: [
      { itemKey: 'users' },
      { itemKey: 'login-events' },
      { itemKey: 'default-password' },
      { itemKey: 'teams' },
      { itemKey: 'enterprise-integration' },
      { itemKey: 'interaction-endpoints' },
      { itemKey: 'interaction-devices' },
      { itemKey: 'node-pairing' }
    ]
  },
  {
    key: 'cost-governance',
    label: '成本与治理',
    icon: WalletCards,
    children: [{ itemKey: 'usage' }, { itemKey: 'exchange-rates' }, { itemKey: 'quotas' }]
  },
  {
    key: 'operations',
    label: '运行与运维',
    icon: Activity,
    children: [
      'interaction-ops',
      'computer-use-guide',
      'instances',
      'sandboxes',
      'capacity',
      'observability',
      'runtime-events',
      'risks'
    ].map((itemKey) => ({ itemKey }))
  },
  { itemKey: 'capability-policies', label: '能力策略' },
  { itemKey: 'audit', label: '审计日志' }
];

export function AdminConsoleMenu({
  activeKey,
  ariaLabel,
  collapsed,
  excludedGroups = [],
  searching = false,
  onNavigate,
  items
}: AdminConsoleMenuProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const view = items[0]?.view ?? 'tenant';
  const layout = getAdminMenuLayout(view);
  const visibleItems = useMemo(
    () => items.filter((item) => !excludedGroups.includes(item.group)),
    [excludedGroups, items]
  );
  const activeParent = findAdminMenuParent(layout, activeKey);
  const activeParentKey = activeParent ? `group:${activeParent.key}` : undefined;
  const [openKeys, setOpenKeys] = useState<string[]>(() =>
    activeParentKey ? [activeParentKey] : []
  );

  useEffect(() => {
    if (!activeParentKey) return;
    setOpenKeys((current) =>
      current.includes(activeParentKey) ? current : [...current, activeParentKey]
    );
  }, [activeParentKey]);

  const menuItems = useMemo<MenuProps['items']>(
    () =>
      layout
        .map((node) => buildMenuNode(node, visibleItems, t, location.pathname, onNavigate))
        .filter((item): item is NonNullable<typeof item> => item !== null),
    [layout, location.pathname, onNavigate, t, visibleItems]
  );

  return (
    <Menu
      aria-label={ariaLabel}
      className="admin-console-menu"
      inlineCollapsed={collapsed}
      inlineIndent={8}
      expandIcon={({ isOpen }) =>
        isOpen ? (
          <ChevronDown className="keeco-console-menu-chevron" size={16} aria-hidden />
        ) : (
          <ChevronRight className="keeco-console-menu-chevron" size={16} aria-hidden />
        )
      }
      items={menuItems}
      mode="inline"
      openKeys={
        searching
          ? layout.flatMap((node) => ('children' in node ? [`group:${node.key}`] : []))
          : openKeys
      }
      selectedKeys={activeKey ? [activeKey] : []}
      onClick={({ key }) => {
        const target = visibleItems.find((item) => item.key === key);
        if (target) {
          navigate(rebaseAdminHref(target.to, location.pathname));
          onNavigate?.();
        }
      }}
      onOpenChange={(keys) => {
        if (!searching) setOpenKeys(keys);
      }}
    />
  );
}

function buildMenuNode(
  node: MenuNode,
  items: AdminNavigationItemDefinition[],
  t: (key: string) => string,
  pathname: string,
  onNavigate?: () => void
): NonNullable<MenuProps['items']>[number] | null {
  if ('itemKey' in node) return buildDirectItem(node, items, t, pathname, onNavigate);

  const children = node.children
    .map((child) => buildDirectItem(child, items, t, pathname, onNavigate))
    .filter((item): item is NonNullable<typeof item> => item !== null);
  if (children.length === 0) return null;

  const Icon = node.icon;
  return {
    key: `group:${node.key}`,
    icon: <ApplicationGlyph icon={Icon} size={18} />,
    label: node.label,
    popupClassName: 'admin-console-submenu-popup',
    children
  };
}

function buildDirectItem(
  node: DirectMenuNode,
  items: AdminNavigationItemDefinition[],
  t: (key: string) => string,
  pathname: string,
  onNavigate?: () => void
): NonNullable<MenuProps['items']>[number] | null {
  const item = items.find((candidate) => candidate.key === node.itemKey);
  if (!item) return null;
  const Icon = node.icon ?? item.icon;
  const label = node.label ?? tFallback(t, item.i18nKey, item.fallbackLabel);
  return {
    key: item.key,
    icon: <ApplicationGlyph icon={Icon} size={18} />,
    label: (
      <Link
        to={rebaseAdminHref(item.to, pathname)}
        onClick={(event) => {
          event.stopPropagation();
          if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onNavigate?.();
        }}
      >
        {label}
      </Link>
    ),
    title: label
  };
}

export function getAdminMenuLayout(view: AdminNavigationView) {
  return view === 'center' ? centerMenuLayout : tenantMenuLayout;
}

export function findAdminMenuParent(layout: MenuNode[], itemKey: string) {
  return layout.find(
    (node): node is SubMenuNode =>
      'children' in node && node.children.some((item) => item.itemKey === itemKey)
  );
}

export function findAdminMenuItem(layout: MenuNode[], itemKey: string) {
  for (const node of layout) {
    if ('itemKey' in node && node.itemKey === itemKey) return node;
    if ('children' in node) {
      const child = node.children.find((item) => item.itemKey === itemKey);
      if (child) return child;
    }
  }
  return undefined;
}

function tFallback(t: (key: string) => string, key: string, fallback: string) {
  const value = t(key);
  return value === key ? fallback : value;
}

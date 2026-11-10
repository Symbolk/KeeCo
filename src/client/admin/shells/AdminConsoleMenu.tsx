import { ApplicationGlyph } from '@keeco/components/basic/ApplicationGlyph';
import { menuApplications } from '../../shared/menu/registry';
import { Menu } from '@keeco/components/basic';
import type { MenuProps } from '@keeco/components/basic';
import { Bot, Boxes, Building2, WalletCards, Gauge, Activity } from 'lucide-react';
import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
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
}

export interface SubMenuNode {
  key: string;
  label: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  children: Array<DirectMenuNode>;
}

export type MenuNode = DirectMenuNode | SubMenuNode;

const centerMenuLayout: MenuNode[] = [
  {
    key: 'overview',
    label: '平台总览',
    icon: Gauge,
    children: [{ itemKey: 'overview' }, { itemKey: 'risks' }]
  },
  { itemKey: 'tenants' },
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
    children: ['instances', 'sandboxes', 'capacity', 'observability', 'runtime-events'].map(
      (itemKey) => ({ itemKey })
    )
  },
  { itemKey: 'usage' },
  { itemKey: 'audit' },
  { itemKey: 'login-hosts' },
  { itemKey: 'branding' }
];

const tenantMenuLayout: MenuNode[] = [
  {
    key: 'overview',
    label: '工作区总览',
    icon: Gauge,
    children: [{ itemKey: 'overview', label: '总览' }, { itemKey: 'risks' }]
  },
  {
    key: 'models-and-providers',
    label: '模型与供应商',
    icon: Boxes,
    children: [
      { itemKey: 'endpoints', label: '供应商' },
      { itemKey: 'models', label: '模型' },
      { itemKey: 'speech-recognition', label: '语音识别' },
      { itemKey: 'gateway-security', label: '安全' },
      { itemKey: 'traces', label: '链路追踪' }
    ]
  },
  { itemKey: 'tags' },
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
      'runtime-events'
    ].map((itemKey) => ({ itemKey }))
  },
  { itemKey: 'capability-policies' },
  { itemKey: 'audit' }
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
        .map((node) => buildMenuNode(node, visibleItems, t, onNavigate))
        .filter((item): item is NonNullable<typeof item> => item !== null),
    [layout, t, visibleItems, onNavigate]
  );

  return (
    <Menu
      aria-label={ariaLabel}
      className="admin-console-menu"
      inlineCollapsed={collapsed}
      inlineIndent={18}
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
          navigate(target.to);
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
  onNavigate?: () => void
): NonNullable<MenuProps['items']>[number] | null {
  if ('itemKey' in node) return buildDirectItem(node, items, t, onNavigate);

  const children = node.children
    .map((child) => buildDirectItem(child, items, t, onNavigate))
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
  onNavigate?: () => void
): NonNullable<MenuProps['items']>[number] | null {
  const item = items.find((candidate) => candidate.key === node.itemKey);
  if (!item) return null;
  const Icon = item.icon;
  const label = node.label ?? tFallback(t, item.i18nKey, item.fallbackLabel);
  return {
    key: item.key,
    icon: <ApplicationGlyph icon={Icon} size={18} />,
    label: (
      <Link
        to={item.to}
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
  const scope = view === 'center' ? 'platform' : 'tenant';
  return (view === 'center' ? centerMenuLayout : tenantMenuLayout).map((node) => {
    if ('itemKey' in node) return node;
    const application = menuApplications.find((item) => item.id === `${scope}.${node.key}`);
    return application ? { ...node, label: application.name, icon: application.icon.glyph } : node;
  });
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

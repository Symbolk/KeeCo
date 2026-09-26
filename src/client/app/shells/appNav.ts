import {
  Bell,
  BookOpen,
  Brain,
  CalendarClock,
  House,
  LayoutGrid,
  SquarePen,
  Workflow,
  type LucideIcon
} from 'lucide-react';

export type AppRootNavAction = 'new-collaboration' | 'automation';

export interface AppRootNavItem {
  key: string;
  label: string;
  description: string;
  icon: LucideIcon;
  to?: string;
  action?: AppRootNavAction;
}

export const appNavItems: AppRootNavItem[] = [
  {
    key: 'desktop',
    label: '桌面',
    description: '回到 KeeCo 工作空间',
    icon: House,
    to: '/'
  },
  {
    key: 'new-collaboration',
    label: '发起协作',
    description: '进入协作空间，开始一项新协作',
    icon: SquarePen,
    to: '/agent',
    action: 'new-collaboration'
  },
  {
    key: 'automation',
    label: '自动任务',
    description: '按计划自动执行重复任务',
    icon: CalendarClock,
    to: '/automations',
    action: 'automation'
  },
  {
    key: 'conversion',
    label: '能力转化',
    description: '把已有材料转化成可调用的平台能力',
    icon: Workflow,
    to: '/?purpose=conversion'
  },
  {
    key: 'market',
    label: '插件•技能',
    description: '浏览智能体、模型、插件、技能与工作流',
    icon: LayoutGrid,
    to: '/market'
  },
  {
    key: 'knowledge',
    label: '知识库',
    description: '管理可供智能体检索的知识',
    icon: BookOpen,
    to: '/knowledge'
  },
  {
    key: 'memory',
    label: '记忆',
    description: '个人知识与长期记忆',
    icon: Brain,
    to: '/memory'
  },
  {
    key: 'notifications',
    label: '通知中心',
    description: '查看与你相关的消息与提醒',
    icon: Bell,
    to: '/notifications'
  }
];

export const appNavPlanningCopy: Record<Exclude<AppRootNavAction, 'new-collaboration'>, string> = {
  automation: '打开自动任务'
};

export function isAppRootNavActive(item: AppRootNavItem, pathname: string, search = ''): boolean {
  if (item.key === 'desktop') return pathname === '/' && !search;
  const purpose = new URLSearchParams(search).get('purpose')?.trim();
  if (item.key === 'new-collaboration') {
    const cid = new URLSearchParams(search).get('cid')?.trim();
    if (cid || purpose === 'conversion' || purpose === 'automation') return false;
    return pathname === '/agent' || (pathname === '/' && Boolean(search));
  }
  if (item.key === 'automation' && pathname === '/' && purpose === 'automation') return true;
  if (item.key === 'market') {
    return (
      pathname === '/market' ||
      pathname.startsWith('/market/') ||
      pathname === '/aaas' ||
      pathname.startsWith('/aaas/') ||
      pathname.startsWith('/skills') ||
      pathname.startsWith('/plugins')
    );
  }
  if (item.key === 'conversion') {
    return (
      (pathname === '/' && purpose === 'conversion') ||
      pathname === '/asset-conversion' ||
      pathname.startsWith('/asset-conversion/')
    );
  }
  if (!item.to) return false;
  return pathname === item.to || pathname.startsWith(`${item.to}/`);
}

export function appNavSelectedKey(pathname: string, search = ''): string | undefined {
  return appNavItems.find((item) => isAppRootNavActive(item, pathname, search))?.key;
}

export function isAppSettingsPath(pathname: string): boolean {
  return pathname === '/settings' || pathname.startsWith('/settings/');
}

export function settingsReturnPath(from: unknown): string {
  if (typeof from !== 'string') return '/';
  const path = from.trim();
  if (
    !path.startsWith('/') ||
    path.startsWith('//') ||
    isAppSettingsPath(path.split('?')[0] ?? '')
  ) {
    return '/';
  }
  return path;
}

export const appSidebarCollapsedStorageKey = 'tlaic.app.sidebar-collapsed';

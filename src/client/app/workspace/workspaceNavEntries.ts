import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import {
  Bot,
  Boxes,
  Brain,
  CalendarClock,
  Folder,
  LayoutGrid,
  MessageSquare,
  Plug,
  Puzzle,
  Shield,
  Sparkles,
  UserRound,
  Workflow,
  type LucideIcon
} from 'lucide-react';

/**
 * Shared workspace navigation config (phone bottom navigation design,
 * 2026-10-23): the desktop rail and the phone bottom bar consume the SAME
 * entries — grouping and display aliases live here, routes and permissions
 * stay with the application catalog and the pages themselves.
 */
export interface WorkspaceNavEntry {
  key: string;
  label: string;
  title: string;
  href: string;
  Icon: LucideIcon;
  matches: (path: string, search: string) => boolean;
}

const homeMatches = (path: string, search: string) =>
  ((path === '/' || path === '/desktop') && !new URLSearchParams(search).has('purpose')) ||
  /^\/session(\/|$)/.test(path);

const workspaceCatalogEntries: readonly WorkspaceNavEntry[] = [
  {
    key: 'home',
    get label() {
      return interfaceCopy('会话');
    },
    get title() {
      return interfaceCopy('会话');
    },
    href: '/',
    Icon: MessageSquare,
    matches: homeMatches
  },
  {
    key: 'resources',
    get label() {
      return interfaceCopy('资料');
    },
    get title() {
      return interfaceCopy('文件与资料');
    },
    href: '/files',
    Icon: Folder,
    matches: (path: string) => /^\/(files|highlights)(\/|$)/.test(path)
  },
  {
    key: 'memory',
    get label() {
      return interfaceCopy('记忆');
    },
    get title() {
      return interfaceCopy('记忆');
    },
    href: '/memory/personal',
    Icon: Brain,
    matches: (path: string) => path.startsWith('/memory')
  },
  {
    key: 'agents',
    get label() {
      return interfaceCopy('智能体');
    },
    get title() {
      return interfaceCopy('智能体中心');
    },
    href: '/market/agents',
    Icon: Bot,
    matches: (path: string) => /^\/(market\/agents?|workspace)(\/|$)/.test(path)
  },
  {
    key: 'skills',
    get label() {
      return interfaceCopy('技能');
    },
    get title() {
      return interfaceCopy('技能');
    },
    href: '/market/skills',
    Icon: Sparkles,
    matches: (path: string) => /^\/(market\/skills?|skills)(\/|$)/.test(path)
  },
  {
    key: 'plugins',
    get label() {
      return interfaceCopy('插件');
    },
    get title() {
      return interfaceCopy('插件');
    },
    href: '/market/plugins',
    Icon: Puzzle,
    matches: (path: string) => /^\/(market\/plugins?|plugins)(\/|$)/.test(path)
  },
  {
    key: 'connections',
    get label() {
      return interfaceCopy('连接器');
    },
    get title() {
      return interfaceCopy('连接器');
    },
    href: '/profile/connections',
    Icon: Plug,
    matches: (path: string) => path === '/profile/connections'
  },
  {
    key: 'automation',
    get label() {
      return interfaceCopy('自动化');
    },
    get title() {
      return interfaceCopy('自动化任务');
    },
    href: '/automations',
    Icon: CalendarClock,
    matches: (path: string) => path.startsWith('/automations')
  },
  {
    key: 'authorizations',
    get label() {
      return interfaceCopy('授权');
    },
    get title() {
      return interfaceCopy('能力与授权');
    },
    href: '/authorizations',
    Icon: Shield,
    matches: (path: string) => path === '/authorizations'
  }
];

export const workspaceNavEntries = workspaceCatalogEntries.filter((entry) =>
  [
    'home',
    'resources',
    'plugins',
    'skills',
    'connections',
    'automation',
    'authorizations'
  ].includes(entry.key)
);

export const workspaceNavMoreEntries: readonly WorkspaceNavEntry[] = [
  {
    key: 'models',
    get label() {
      return interfaceCopy('模型');
    },
    get title() {
      return interfaceCopy('模型');
    },
    href: '/market/models',
    Icon: Boxes,
    matches: (path: string) => /^\/(market\/models|maas)(\/|$)/.test(path)
  },
  {
    key: 'workflows',
    get label() {
      return interfaceCopy('工作流');
    },
    get title() {
      return interfaceCopy('工作流');
    },
    href: '/market/workflows',
    Icon: Workflow,
    matches: (path: string) => /^\/market\/workflows?(\/|$)/.test(path)
  }
];

/** Phone bottom bar display aliases; identity still comes from the catalog. */
export const workspaceMobileNav = {
  sessions: {
    get label() {
      return interfaceCopy('会话');
    },
    get title() {
      return interfaceCopy('会话');
    },
    Icon: MessageSquare,
    matches: homeMatches
  },
  applications: {
    get label() {
      return interfaceCopy('应用');
    },
    get title() {
      return interfaceCopy('全部应用');
    },
    Icon: LayoutGrid
  },
  account: {
    get label() {
      return interfaceCopy('我的');
    },
    get title() {
      return interfaceCopy('个人中心');
    },
    Icon: UserRound
  }
} as const;

export function isWorkspaceHomePath(pathname: string, search = ''): boolean {
  return homeMatches(pathname, search);
}

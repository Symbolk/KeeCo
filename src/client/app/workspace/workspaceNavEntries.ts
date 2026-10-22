import {
  Bot,
  Boxes,
  Brain,
  CalendarClock,
  Folder,
  LayoutGrid,
  MessageSquare,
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

export const workspaceNavEntries: readonly WorkspaceNavEntry[] = [
  {
    key: 'home',
    label: '会话',
    title: '会话',
    href: '/',
    Icon: MessageSquare,
    matches: homeMatches
  },
  {
    key: 'resources',
    label: '资料',
    title: '文件与资料',
    href: '/files',
    Icon: Folder,
    matches: (path: string) => /^\/(files|highlights)(\/|$)/.test(path)
  },
  {
    key: 'memory',
    label: '记忆',
    title: '记忆',
    href: '/memory/personal',
    Icon: Brain,
    matches: (path: string) => path.startsWith('/memory')
  },
  {
    key: 'agents',
    label: '智能体',
    title: '智能体中心',
    href: '/market/agents',
    Icon: Bot,
    matches: (path: string) => /^\/(market\/agents?|workspace)(\/|$)/.test(path)
  },
  {
    key: 'skills',
    label: '技能',
    title: '技能',
    href: '/market/skills',
    Icon: Sparkles,
    matches: (path: string) => /^\/(market\/skills?|skills)(\/|$)/.test(path)
  },
  {
    key: 'plugins',
    label: '插件',
    title: '插件',
    href: '/market/plugins',
    Icon: Puzzle,
    matches: (path: string) => /^\/(market\/plugins?|plugins)(\/|$)/.test(path)
  },
  {
    key: 'automation',
    label: '自动化',
    title: '自动化任务',
    href: '/automations',
    Icon: CalendarClock,
    matches: (path: string) => path.startsWith('/automations')
  },
  {
    key: 'authorizations',
    label: '授权',
    title: '能力与授权',
    href: '/authorizations',
    Icon: Shield,
    matches: (path: string) => path === '/authorizations'
  }
];

export const workspaceNavMoreEntries: readonly WorkspaceNavEntry[] = [
  {
    key: 'genui',
    label: 'GenUI',
    title: 'GenUI',
    href: '/market/genui',
    Icon: Sparkles,
    matches: (path: string) => /^\/market\/genui(\/|$)/.test(path)
  },
  {
    key: 'models',
    label: '模型',
    title: '模型',
    href: '/market/models',
    Icon: Boxes,
    matches: (path: string) => /^\/(market\/models|maas)(\/|$)/.test(path)
  },
  {
    key: 'workflows',
    label: '工作流',
    title: '工作流',
    href: '/market/workflows',
    Icon: Workflow,
    matches: (path: string) => /^\/market\/workflows?(\/|$)/.test(path)
  }
];

/** Phone bottom bar display aliases; identity still comes from the catalog. */
export const workspaceMobileNav = {
  sessions: { label: '会话', title: '会话', Icon: MessageSquare, matches: homeMatches },
  applications: { label: '应用', title: '全部应用', Icon: LayoutGrid },
  account: { label: '我的', title: '个人中心', Icon: UserRound }
} as const;

export function isWorkspaceHomePath(pathname: string, search = ''): boolean {
  return homeMatches(pathname, search);
}

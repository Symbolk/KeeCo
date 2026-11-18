import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import {
  MessagesSquare,
  Folder,
  Blocks,
  Workflow,
  ShieldCheck,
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
    Icon: MessagesSquare,
    matches: homeMatches
  },
  {
    key: 'resources',
    get label() {
      return interfaceCopy('资料');
    },
    get title() {
      return interfaceCopy('资料');
    },
    href: '/files',
    Icon: Folder,
    matches: (path: string) => /^\/(files|highlights|memory|knowledge)(\/|$)/.test(path)
  },
  {
    key: 'capabilities',
    get label() {
      return interfaceCopy('能力');
    },
    get title() {
      return interfaceCopy('能力');
    },
    href: '/market/protocols',
    Icon: Blocks,
    matches: (path: string) =>
      /^\/(market|plugins|skills|maas)(\/|$)/.test(path) || path === '/profile/model-access'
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
    Icon: Workflow,
    matches: (path: string) => path.startsWith('/automations')
  },
  {
    key: 'authorizations',
    get label() {
      return interfaceCopy('授权');
    },
    get title() {
      return interfaceCopy('授权');
    },
    href: '/authorizations',
    Icon: ShieldCheck,
    matches: (path: string) => path === '/authorizations'
  }
];

export const workspaceNavEntries = workspaceCatalogEntries;

/** Hosts share destinations; each destination reports actual capability availability. */
export function workspaceEntriesForHost(_native: boolean): readonly WorkspaceNavEntry[] {
  return workspaceNavEntries;
}

export const workspaceNavMoreEntries: readonly WorkspaceNavEntry[] = [];

/** Phone bottom bar display aliases; identity still comes from the catalog. */
export const workspaceMobileNav = {
  sessions: {
    get label() {
      return interfaceCopy('会话');
    },
    get title() {
      return interfaceCopy('会话');
    },
    Icon: spectrumIcons.chat,
    matches: homeMatches
  },
  applications: {
    get label() {
      return interfaceCopy('应用');
    },
    get title() {
      return interfaceCopy('全部应用');
    },
    Icon: spectrumIcons.application
  },
  account: {
    get label() {
      return interfaceCopy('我的');
    },
    get title() {
      return interfaceCopy('个人中心');
    },
    Icon: spectrumIcons.profile
  }
} as const;

export function isWorkspaceHomePath(pathname: string, search = ''): boolean {
  return homeMatches(pathname, search);
}

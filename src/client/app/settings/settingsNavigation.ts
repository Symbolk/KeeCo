import {
  UserRound,
  Bell,
  BookOpen,
  Bot,
  Brain,
  CircleHelp,
  Download,
  KeyRound,
  Monitor,
  Plug,
  Server,
  Settings2,
  Workflow,
  ChartNoAxesCombined,
  ReceiptText
} from 'lucide-react';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { marketplaceTabFromPath } from '../pages/marketRoutes';

export const settingsGroups = [
  {
    label: '基础设置',
    items: [
      { id: 'account', label: '我的 KeeCo', href: '/profile', Icon: UserRound },
      { id: 'general', label: '常规', href: '/settings', Icon: Settings2 },
      { id: 'companion', label: '考拉', href: '/settings/companion', Icon: Bot },
      { id: 'notifications', label: '通知', href: '/notifications', Icon: Bell }
    ]
  },
  {
    label: '数据与记忆',
    items: [
      { id: 'memory', label: '记忆', href: '/memory/personal', Icon: Brain },
      { id: 'knowledge', label: '知识库', href: '/knowledge', Icon: BookOpen }
    ]
  },
  {
    label: '能力管理',
    items: [
      { id: 'model-access', label: '模型接入', href: '/profile/model-access', Icon: Plug },
      { id: 'agents', label: '智能体', href: '/market/agents', Icon: Bot },
      { id: 'models', label: '模型', href: '/market/models', Icon: Server },
      { id: 'workflows', label: '工作流', href: '/market/workflows', Icon: Workflow }
    ]
  },
  {
    label: '账号与安全',
    items: [
      { id: 'devices', label: '设备', href: '/profile/devices', Icon: Monitor },
      { id: 'api-keys', label: 'API Keys', href: '/profile/api-keys', Icon: KeyRound },
      { id: 'token', label: 'Token 用量', href: '/profile/token', Icon: ChartNoAxesCombined },
      { id: 'billing', label: '费用账单', href: '/profile/billing', Icon: ReceiptText }
    ]
  },
  {
    label: '关于',
    items: [
      { id: 'about', label: '版本与帮助', href: '/settings?section=about', Icon: CircleHelp },
      { id: 'downloads', label: '下载应用', href: '/profile/downloads', Icon: Download }
    ]
  }
] as const;

export function isSettingsManagedPath(path: string): boolean {
  if (
    path === '/market' ||
    /^\/market\/(plugins?|skills?)(\/|$)/.test(path) ||
    path === '/profile/connections' ||
    path === '/authorizations'
  )
    return false;
  return /^\/(settings|memory|knowledge|market|notifications|authorizations|profile)(\/|$)/.test(
    path
  );
}

export function settingsSectionFor(path: string, search = '', hash = ''): string {
  if (path === '/settings/companion') return 'companion';
  if (path === '/settings') {
    if (hash === '#settings-about') return 'about';
    const section = new URLSearchParams(search).get('section') || 'general';
    return section === 'about' ? 'about' : 'general';
  }
  if (path === '/profile/card') return 'account';
  if (path === '/profile/insights') return 'token';
  if (path.startsWith('/profile')) return path.split('/')[2] || 'account';
  if (path === '/market') return 'plugins';
  if (path.startsWith('/market/')) return marketplaceTabFromPath(path);
  return path.split('/')[1] || 'general';
}

export function translatedSettingsGroups() {
  return settingsGroups.map((group) => ({
    label: interfaceCopy(group.label),
    items: group.items.map((item) => ({ ...item, label: interfaceCopy(item.label) }))
  }));
}

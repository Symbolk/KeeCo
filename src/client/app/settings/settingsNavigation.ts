import { i18n } from '@keeco/shared/i18n';
import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { CircleHelp, Download, PanelsTopLeft } from 'lucide-react';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { marketplaceTabFromPath } from '../../shared/menu/marketRoutes';

export const settingsGroups = [
  {
    label: '基础设置',
    items: [
      { id: 'general', label: '常规', href: '/settings', Icon: spectrumIcons.settings },
      { id: 'models', label: '模型', href: '/settings/models', Icon: spectrumIcons.model },
      {
        id: 'companion',
        label: '常驻会话',
        href: '/settings/companion',
        Icon: spectrumIcons.agent
      },
      {
        id: 'notifications',
        label: '通知',
        href: '/notifications',
        Icon: spectrumIcons.notification
      }
    ]
  },
  {
    label: '账号与设备',
    items: [
      { id: 'account', label: '账号', href: '/profile', Icon: spectrumIcons.profile },
      { id: 'devices', label: '我的设备', href: '/profile/devices', Icon: spectrumIcons.desktop },
      {
        id: 'connections',
        label: '连接',
        href: '/profile/connections',
        Icon: spectrumIcons.plugin
      },
      { id: 'api-keys', label: 'API Keys', href: '/profile/api-keys', Icon: spectrumIcons.key },
      { id: 'token', label: 'Token 用量', href: '/profile/token', Icon: spectrumIcons.chart },
      { id: 'billing', label: '费用账单', href: '/profile/billing', Icon: spectrumIcons.billing }
    ]
  },
  {
    label: '能力管理',
    items: [
      {
        id: 'capability-agents',
        label: '智能体',
        href: '/settings/capabilities/agents',
        Icon: spectrumIcons.agent
      },
      {
        id: 'capability-plugins',
        label: '插件',
        href: '/settings/capabilities/plugins',
        Icon: spectrumIcons.plugin
      },
      {
        id: 'capability-skills',
        label: '技能',
        href: '/settings/capabilities/skills',
        Icon: spectrumIcons.skill
      },
      {
        id: 'capability-mcp',
        label: 'MCP',
        href: '/settings/capabilities/mcp',
        Icon: spectrumIcons.mcp
      }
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
  if (/^\/(market|memory|knowledge)(\/|$)/.test(path) || path === '/authorizations') return false;
  return /^\/(settings|notifications|profile)(\/|$)/.test(path);
}

export function settingsSectionFor(path: string, search = '', hash = ''): string {
  if (path.startsWith('/settings/capabilities/')) return `capability-${path.split('/')[3]}`;
  if (path === '/settings/models' || path === '/profile/model-access') return 'models';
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

export function translatedSettingsGroups(options?: {
  native?: boolean;
  local?: boolean;
  management?: boolean;
}) {
  const local = options?.local || options?.native;
  return settingsGroups
    .map((group) => ({
      label: interfaceCopy(local && group.label === '账号与设备' ? '设备与连接' : group.label),
      items: [
        ...group.items,
        ...(group.label === '账号与设备' && options?.management && !local
          ? [{ id: 'management', label: '管理后台', href: '/admin', Icon: PanelsTopLeft }]
          : [])
      ]
        .filter(
          (item) =>
            !(
              options?.local &&
              !options.native &&
              [
                'models',
                'downloads',
                'capability-agents',
                'capability-plugins',
                'capability-skills',
                'capability-mcp'
              ].includes(item.id)
            )
        )
        .filter((item) => !(local && ['account', 'api-keys', 'token', 'billing'].includes(item.id)))
        .filter(
          (item) =>
            !options?.native ||
            ['general', 'models', 'devices', 'connections', 'about'].includes(item.id) ||
            item.id.startsWith('capability-')
        )
        .map((item) => ({
          ...item,
          label:
            item.id === 'general' ? i18n.t('settings.common.general') : interfaceCopy(item.label)
        }))
    }))
    .filter((group) => group.items.length > 0);
}

/** The compact shell and settings content share one route-derived title. */
export function settingsPageTitle(path: string, search = '', hash = ''): string {
  const id = settingsSectionFor(path, search, hash);
  const detail = new URLSearchParams(search).get('section');
  const details: Record<string, string> = {
    appearance: '语言与字体',
    preferences: '会话偏好',
    voice: '语音输入',
    performance: '性能与存储'
  };
  if (path === '/settings' && detail && details[detail]) return interfaceCopy(details[detail]);
  if (path === '/settings' && !search && !hash) return interfaceCopy('设置');
  return (
    translatedSettingsGroups()
      .flatMap((group) => group.items)
      .find((item) => item.id === id)?.label ?? interfaceCopy('设置')
  );
}

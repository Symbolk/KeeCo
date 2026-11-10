import type { AppStoreInstallation, AppStoreCategory } from '@keeco/contracts';

export const storeCategories: { key: AppStoreCategory; path: string; label: string }[] = [
  { key: 'builtin-app', path: 'builtin-apps', label: '内置应用' },
  { key: 'os-app', path: 'os-apps', label: '系统应用' },
  { key: 'external-app', path: 'external-apps', label: '外部应用' }
];

const legacyCompositionCategories = [
  { key: 'agent', path: 'agents', label: '智能体' },
  { key: 'skill', path: 'skills', label: '技能' },
  { key: 'workflow', path: 'workflows', label: '工作流' },
  { key: 'model', path: 'models', label: '模型' },
  { key: 'plugin', path: 'plugins', label: '插件' }
];

export function storeCategory(pathname: string, params: URLSearchParams): AppStoreCategory | 'all' {
  const explicit = params.get('category');
  if (explicit === 'all') return 'all';
  if (legacyCompositionCategories.some((entry) => entry.key === explicit)) return 'all';
  // Pre-taxonomy deep links retain their original KeeCo built-in domain meaning.
  if (explicit === 'system-app') return 'builtin-app';
  if (
    !storeCategories.some((entry) => entry.key === explicit) &&
    ['/market/system-app', '/market/system-apps'].includes(pathname)
  )
    return 'builtin-app';
  if (
    !storeCategories.some((entry) => entry.key === explicit) &&
    legacyCompositionCategories.some(
      (entry) =>
        pathname === `/market/${entry.path}` ||
        pathname.startsWith(`/market/${entry.path}/`) ||
        pathname === `/market/${entry.key}`
    )
  )
    return 'all';
  return (
    storeCategories.find((entry) => entry.key === explicit)?.key ??
    storeCategories.find(
      // Existing detail/management routes retain their canonical category before the default.
      (entry) =>
        pathname === `/market/${entry.path}` ||
        pathname.startsWith(`/market/${entry.path}/`) ||
        pathname === `/market/${entry.key}`
    )?.key ??
    'builtin-app'
  );
}

export function storeHref(params: URLSearchParams, values: Record<string, string | null>) {
  const next = new URLSearchParams(params);
  next.delete('layout');
  next.delete('publisher');
  for (const [key, value] of Object.entries(values)) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  return `/market${next.size ? `?${next}` : ''}`;
}

export function installationStatus(installation: AppStoreInstallation): string {
  return {
    pending: '安装中',
    ready: installation.admissionOpen ? '已安装' : '已安装 · 访问已关闭',
    failed: '安装失败',
    disabled: '已停用',
    uninstalling: '卸载中',
    uninstalled: '已卸载'
  }[installation.realizationState];
}

export const installationFilters = [
  { value: 'all', label: '全部状态' },
  { value: 'uninstalled', label: '未安装' },
  { value: 'pending', label: '安装中' },
  { value: 'installed', label: '已安装' },
  { value: 'failed', label: '安装失败' },
  { value: 'disabled', label: '已停用' },
  { value: 'uninstalling', label: '卸载中' }
];

export function matchesInstallationFilter(records: AppStoreInstallation[], status: string) {
  const active = records.filter((record) => record.realizationState !== 'uninstalled');
  if (status === 'all') return true;
  if (status === 'uninstalled') return active.length === 0;
  return active.some(
    (record) => record.realizationState === (status === 'installed' ? 'ready' : status)
  );
}

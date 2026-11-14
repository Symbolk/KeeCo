import type { AppStoreInstallation } from '@keeco/contracts';
import type { PluginResourceDetail } from '@keeco/shared/api/pluginResources';
import { isProductManagedApplication } from './appStorePresentation';
import { installationStatus } from './appStoreNavigation';

/** Installation receipts, host availability and access are independent facts. */
export function appStoreStatus(
  detail: PluginResourceDetail,
  installations: AppStoreInstallation[],
  loading: boolean,
  failed: boolean
): string | null {
  const builtin = isProductManagedApplication(detail);
  if (loading) return builtin ? '读取应用状态' : '读取安装状态';
  if (failed) return builtin ? '应用状态未知' : '安装状态未知';
  const active = installations.filter((entry) => entry.realizationState !== 'uninstalled');
  if (!builtin) {
    const feedback = active.flatMap((entry) => {
      if (entry.realizationState === 'ready') return entry.admissionOpen ? [] : ['访问已关闭'];
      if (entry.realizationState === 'disabled') return [];
      return [installationStatus(entry)];
    });
    return feedback.length ? [...new Set(feedback)].join('、') : null;
  }
  if (detail.installAvailable !== true) return '暂不可用';
  if (active.some((entry) => entry.realizationState === 'ready' && entry.admissionOpen))
    return null;
  if (!active.length) return '正在准备';
  return [
    ...new Set(
      active.map(
        (entry) =>
          ({
            pending: '正在准备',
            ready: '访问已关闭',
            failed: '准备失败',
            disabled: '已停用',
            uninstalling: '暂不可用',
            uninstalled: '暂不可用'
          })[entry.realizationState]
      )
    )
  ].join('、');
}

import type { AppStoreInstallation } from '@keeco/contracts';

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

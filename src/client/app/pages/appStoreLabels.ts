import type { AppStoreManifest } from '@keeco/contracts';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';

export const appStoreConfigurationLabel = (
  field: NonNullable<AppStoreManifest['configuration']>[number]
) =>
  field.kind === 'secret-reference' && field.key === 'credential'
    ? interfaceCopy('外部授权')
    : field.kind === 'secret-reference' && field.key === 'applicationCredential'
      ? interfaceCopy('应用身份授权')
      : field.kind === 'string-list' && field.key === 'calendarIds'
        ? interfaceCopy('日历 ID')
        : field.key;

export function appStoreSettingLabel(manifest: AppStoreManifest, key: string) {
  const field = manifest.configuration?.find((entry) => entry.key === key);
  return field ? appStoreConfigurationLabel(field) : key;
}

export function appStorePermissionLabel(permission: string) {
  const names: Record<string, string> = {
    'connector.http-request.get': '读取已授权的 HTTP 服务',
    'connector.http-request.post': '向已授权的 HTTP 服务发送请求'
  };
  return names[permission] ? interfaceCopy(names[permission]) : permission;
}

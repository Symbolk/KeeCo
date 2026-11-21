import { connectionPermissionLabel } from '@keeco/plugins/connections/client/catalogProviders';
import { calendarConfigurationLabel } from '@keeco/plugins/feishu/client/resourceInstallation';
import type { AppStoreManifest } from '@keeco/contracts';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';

export function resourceConfigurationLabel(
  field: NonNullable<AppStoreManifest['configuration']>[number]
) {
  if (field.kind === 'secret-reference' && field.key === 'credential')
    return interfaceCopy('外部授权');
  if (field.kind === 'secret-reference' && field.key === 'applicationCredential')
    return interfaceCopy('应用身份授权');
  const label = calendarConfigurationLabel(field);
  return label ? interfaceCopy(label) : field.key;
}

export function resourceSettingLabel(manifest: AppStoreManifest, key: string) {
  const field = manifest.configuration?.find((entry) => entry.key === key);
  return field ? resourceConfigurationLabel(field) : key;
}

export function resourcePermissionLabel(permission: string) {
  const label = connectionPermissionLabel(permission);
  return label ? interfaceCopy(label) : permission;
}

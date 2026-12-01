import { assetLocalization, type SessionCommandDefinition } from '@keeco/contracts';

/** The catalog detail view and the host command registry share this definition.
 * The definition is browser-safe data; it lives outside the plugin client
 * directory so the host side and the browser export share one source. */
export const permissionCommandDefinition: SessionCommandDefinition = {
  id: 'permission',
  command: '/permission',
  ...assetLocalization({
    name: '权限',
    description: '切换操作批准方式',
    i18n: {
      defaultLocale: 'zh-CN',
      translations: {
        'zh-CN': { name: '权限', description: '切换操作批准方式' },
        en: { name: 'Permissions', description: 'Choose how actions are approved' }
      }
    }
  }),

  plugin: '@keeco/plugins/permission-control',
  version: '0.1.0',
  action: { type: 'permission' }
};

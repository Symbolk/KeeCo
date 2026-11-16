import { dataChatCapabilities } from '@keeco/plugins/builtin/data';
import { pluginPermissionScope } from './plugin-permission-scope.js';
export function dataPluginPermissionScope(
  options: Omit<Parameters<typeof pluginPermissionScope>[0], 'destination' | 'capabilities'>
) {
  return pluginPermissionScope({
    ...options,
    destination: '本机资料与数据',
    capabilities: dataChatCapabilities.map((item) => item.id)
  });
}

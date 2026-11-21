export { createNotificationsPlugin } from './plugin.js';
import { createHostResourcePlugin } from '@keeco/plugin-metadata/host';
export function createNotificationsResourcePlugin(
  options: Pick<Parameters<typeof createHostResourcePlugin>[0], 'service' | 'probe'>
) {
  return createHostResourcePlugin({
    ...options,
    name: 'keeco-notifications',
    provide: 'notificationsPluginHost'
  });
}
export { createMobilePlugin } from './mobile.js';
import { createNotificationsPlugin } from './plugin.js';
import { hostedPlugin } from '@keeco/plugin-metadata/host';
export default hostedPlugin('@keeco/plugins/notifications', createNotificationsPlugin);
export * from '@keeco/notification-service';
export * from './tools.js';

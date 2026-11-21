import { createHostResourcePlugin } from '@keeco/plugin-metadata/host';
export function createCalendarResourcePlugin(
  options: Pick<Parameters<typeof createHostResourcePlugin>[0], 'service' | 'probe'>
) {
  return createHostResourcePlugin({
    ...options,
    name: 'keeco-system-calendar',
    provide: 'calendarPluginHost'
  });
}
export { createMobilePlugin } from './mobile.js';
import { hostedPlugin } from '@keeco/plugin-metadata/host';
export default hostedPlugin('@keeco/plugins/calendar', createCalendarResourcePlugin);

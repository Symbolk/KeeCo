import { createHostResourcePlugin } from '@keeco/plugin-metadata/host';
export function createSessionsResourcePlugin(
  options: Pick<Parameters<typeof createHostResourcePlugin>[0], 'service' | 'probe'>
) {
  return createHostResourcePlugin({
    ...options,
    name: 'keeco-sessions',
    provide: 'sessionsPluginHost'
  });
}
export { createMobilePlugin } from './mobile.js';
import { hostedPlugin } from '@keeco/plugin-metadata/host';
export default hostedPlugin('@keeco/plugins/sessions', createSessionsResourcePlugin);
export * from './index.js';
export * from '@keeco/session';

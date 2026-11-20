export * from './index.js';
import { createHostResourcePlugin } from '@keeco/plugin-metadata/host';
export function createFilesResourcePlugin(
  options: Pick<Parameters<typeof createHostResourcePlugin>[0], 'service' | 'probe'>
) {
  return createHostResourcePlugin({
    ...options,
    name: 'keeco-personal-files',
    provide: 'filesPluginHost'
  });
}
export { createMobilePlugin } from './mobile.js';
import { createPersonalFilesPlugin } from './index.js';
import { hostedPlugin } from '@keeco/plugin-metadata/host';
export default hostedPlugin('@keeco/plugins/files', createPersonalFilesPlugin);

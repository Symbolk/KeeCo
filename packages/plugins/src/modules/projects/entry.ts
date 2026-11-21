import { createHostResourcePlugin } from '@keeco/plugin-metadata/host';
export function createProjectsResourcePlugin(
  options: Pick<Parameters<typeof createHostResourcePlugin>[0], 'service' | 'probe'>
) {
  return createHostResourcePlugin({
    ...options,
    name: 'keeco-projects',
    provide: 'projectsPluginHost'
  });
}
export { createMobilePlugin } from './mobile.js';
import { hostedPlugin } from '@keeco/plugin-metadata/host';
export default hostedPlugin('@keeco/plugins/projects', createProjectsResourcePlugin);
export * from './index.js';

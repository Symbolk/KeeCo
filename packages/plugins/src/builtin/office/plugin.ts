import { ComputeHost, type ComputeHostOptions } from '@keeco/office';
import type { Context } from '@keeco/cordis';
import { provideOfficeSkills } from './skills.js';
import {
  OfficeHost as SharedOfficeHost,
  createOfficePlugin as sharedPlugin,
  createDocumentOfficePlugin as sharedDocumentPlugin,
  officeProjection,
  officeManagement,
  type OfficePluginOptions as SharedOptions
} from './plugin-core.js';
export { officeProjection, officeManagement };
export interface OfficePluginOptions extends Omit<
  SharedOptions,
  'computeFactory' | 'provideSkills'
> {
  computeOptions?: ComputeHostOptions;
}
function facilities(options: OfficePluginOptions): SharedOptions {
  return {
    ...options,
    computeFactory: () => new ComputeHost(options.computeOptions),
    provideSkills: (ctx) => {
      if (options.skills && options.skillArtifacts)
        provideOfficeSkills(ctx, options.skills, options.skillArtifacts, options.skillDefinitions);
    }
  };
}
export class OfficeHost extends SharedOfficeHost {
  constructor(ctx: Context, options: OfficePluginOptions) {
    super(ctx, facilities(options));
  }
}
export function createOfficePlugin(options: OfficePluginOptions) {
  return sharedPlugin(facilities(options));
}
export function createDocumentOfficePlugin(options: Omit<OfficePluginOptions, 'store'>) {
  return sharedDocumentPlugin({
    ...options,
    computeFactory: () => new ComputeHost(options.computeOptions),
    provideSkills: (ctx) => {
      if (options.skills && options.skillArtifacts)
        provideOfficeSkills(ctx, options.skills, options.skillArtifacts, options.skillDefinitions);
    }
  });
}

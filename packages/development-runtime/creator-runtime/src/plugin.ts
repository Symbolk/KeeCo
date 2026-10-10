import { Service, type Context, type Plugin } from '@keeco/cordis';
import { CreatorRegistry } from './registry.js';

declare module '@keeco/cordis' {
  interface Context {
    creatorRegistry: CreatorRegistryHost;
  }
}

export class CreatorRegistryHost extends Service {
  constructor(
    ctx: Context,
    readonly registry: CreatorRegistry
  ) {
    super(ctx, 'creatorRegistry');
  }
}

export function createCreatorRegistryPlugin(registry: CreatorRegistry): Plugin.Object {
  return {
    name: 'keeco-creator-registry',
    apply(ctx) {
      new CreatorRegistryHost(ctx, registry);
    }
  };
}

import type { Plugin } from '@keeco/cordis';
import {
  createDeviceAuthorizationFlow,
  type DeviceAuthorizationFlow,
  type DeviceAuthorizationFlowDeps
} from './flow/index.js';

declare module '@keeco/cordis' {
  interface Context {
    enterpriseLink: DeviceAuthorizationFlow;
  }
}

/** One authorization flow per activation. Durable grants remain in the host identity store. */
export function createEnterpriseLinkPlugin(deps: DeviceAuthorizationFlowDeps): Plugin.Object {
  return {
    name: 'keeco-enterprise-link',
    provide: ['enterpriseLink'],
    apply(ctx) {
      const controller = new AbortController();
      ctx.effect(() => () => controller.abort());
      ctx.provide(
        'enterpriseLink',
        createDeviceAuthorizationFlow({ ...deps, signal: controller.signal })
      );
    }
  };
}

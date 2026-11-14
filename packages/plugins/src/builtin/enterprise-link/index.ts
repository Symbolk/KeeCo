import type { Plugin } from '@keeco/cordis';
import { createDeviceAuthorizationFlow, type DeviceAuthorizationFlow, type DeviceAuthorizationFlowDeps } from '@keeco/execution-plane/portable';

declare module '@keeco/cordis' {
  interface Context { enterpriseLink: DeviceAuthorizationFlow }
}

/** One authorization flow per activation. Durable grants remain in the host identity store. */
export function createEnterpriseLinkPlugin(deps: DeviceAuthorizationFlowDeps): Plugin.Object {
  return { name: 'keeco-enterprise-link', provide: ['enterpriseLink'], apply(ctx) {
    ctx.provide('enterpriseLink',createDeviceAuthorizationFlow(deps));
  }};
}

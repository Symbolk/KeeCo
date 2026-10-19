/** Office module: tool registration, Cordis lifecycle, service, format engines and compute workers live here. The kernel retains its independent build boundary. */
export {
  OFFICE_DEPLOYMENT_INSTALLATION,
  OFFICE_PLUGIN_KEY,
  createOfficePluginExecutor,
  createOfficePluginExecutorForHost,
  firstPartyOfficeAuthorizer,
  isOfficeOperation,
  officeAttachmentsFromDocumentHost,
  officePluginGrantVerifier,
  type FirstPartyOfficeAuthorizerOptions,
  type OfficeExecutorBinding,
  type OfficeExecutorOptions,
  type OfficeExecutorRuntime,
  type OfficeInvocationPort
} from './executor.js';
export {
  OfficeHost,
  createDocumentOfficePlugin,
  createOfficePlugin,
  type OfficePluginOptions
} from './plugin.js';

export * from '@keeco/office';
export { officeBuiltinTools } from './tools.js';

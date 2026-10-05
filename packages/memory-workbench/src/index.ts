/**
 * @keeco/memory-workbench (P16 batch 5): user-scoped memory item
 * workbench — domain, import adapter catalog with the bundled OpenClaw
 * sample, store ports with in-memory + PostgreSQL adapters, the use-case
 * service, and the OpenViking plugin client, ported from the legacy Go
 * `memoryworkbench` module.
 */
export * from './types.js';
export type { MemoryWorkbenchPlugin, MemoryWorkbenchStore } from './ports.js';
export {
  memoryImportAdapters,
  lookupMemoryImportAdapter,
  openClawSample,
  validMemoryAdapterId,
  type MemoryImportAdapter
} from './catalog.js';
export { InMemoryMemoryWorkbenchStore } from './memory-store.js';
export { PgMemoryWorkbenchStore } from './pg.js';
export {
  MemoryWorkbenchService,
  validateUserURI,
  type MemoryAdapterView,
  type MemoryHealthResult,
  type MemoryPluginHealth,
  type MemoryPushResult
} from './service.js';
export {
  OpenVikingMemoryPlugin,
  OpenVikingPushError,
  UnavailableMemoryPlugin
} from './openviking.js';
export {
  KEECO_MEM_WORKBENCH_PLUGIN_NAME,
  MemoryWorkbenchServiceHost,
  createMemoryWorkbenchPlugin,
  memoryWorkbenchConfigSchema,
  type MemoryWorkbenchConfig,
  type MemoryWorkbenchServicePluginDeps
} from './plugin.js';

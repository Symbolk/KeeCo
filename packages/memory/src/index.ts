/**
 * @keeco/memory (P16): batch 1 ships the per-tenant memory-store
 * configuration registry ported from the legacy Go `memory` module; batch 2
 * ships the core-memory domain (document contract + Skill guide), its PG
 * stores and the self/collaboration core-memory service.
 */
export * from './types.js';
export type { MemoryStoreRepository } from './store.js';
export { InMemoryMemoryStoreRepository, newMemoryStoreId } from './memory.js';
export { PgMemoryStoreRepository } from './pg.js';
export { MemoryService } from './service.js';
export {
  KEECO_MEM_PLUGIN_NAME,
  MemoryServiceHost,
  createMemoryPlugin,
  memoryConfigSchema,
  type MemoryConfig,
  type MemoryPluginDeps
} from './plugin.js';
export {
  CORE_MEMORY_ENTITY_TYPES,
  CORE_MEMORY_MAX_TEXT_RUNES,
  CORE_MEMORY_REFERENCE_AGENT,
  CORE_MEMORY_REFERENCE_COLLABORATION,
  CORE_MEMORY_REFERENCE_TEAM,
  CORE_MEMORY_REFERENCE_TENANT,
  CORE_MEMORY_REFERENCE_USER_PRIVATE,
  CORE_MEMORY_REFERENCE_USER_PUBLIC,
  CORE_MEMORY_SECTIONS,
  CoreMemoryGuide,
  coreMemoryReferencePath,
  decodeCoreMemoryValue,
  isValidCoreMemoryConsolidation,
  isValidCoreMemoryUpdate,
  isValidSha256Digest,
  loadBundledCoreMemoryGuide
} from './corememory.js';
export type {
  CoreMemoryAgentStore,
  CoreMemoryConsolidationRequest,
  CoreMemoryDocument,
  CoreMemoryEntityType,
  CoreMemoryIdentitySnapshot,
  CoreMemoryIdentityStore,
  CoreMemorySection,
  CoreMemoryUpdateRequest,
  CoreMemoryValue
} from './corememory.js';
export {
  COLLABORATION_MEMORY_UPDATED_EVENT,
  PgCoreMemoryAgentStore,
  PgCoreMemoryCollaborationStore,
  PgCoreMemoryIdentityStore
} from './core-memory-pg.js';
export type { CoreMemoryActor } from './core-memory-pg.js';
export { CoreMemoryService, coreMemoryLayerLabel } from './core-memory-service.js';
export type {
  CollaborationCoreMemorySnapshot,
  CoreMemoryCollaborationAccess,
  CoreMemoryCollaborationMemoryStore,
  CoreMemoryCollaborator,
  CoreMemoryContribution,
  CoreMemoryDocumentView,
  CoreMemoryServiceOptions,
  SelfCoreMemorySnapshot,
  UpdateCoreMemoryInput,
  UpdateSelfCoreMemoryInput
} from './core-memory-service.js';

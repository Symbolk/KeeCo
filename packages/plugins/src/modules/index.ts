/**
 * `@keeco/plugins/builtin` — the builtin module catalogue and the neutral
 * contracts modules share with the host.
 *
 * Individual modules are reached through their own subpath
 * (`@keeco/plugins/builtin/knowledge`); this entry never eagerly imports a
 * business module or an optional driver.
 */
export {
  BUILTIN_OPERATION_BASELINE,
  builtinCapabilityOwner,
  builtinModule,
  builtinModules,
  builtinOperationTotal,
  migratedBuiltinModules,
  pendingBuiltinModules,
  type BuiltinMigrationStatus,
  type BuiltinModuleEntry
} from './catalog.js';
export {
  permissionDigest,
  permissionSource,
  type CapabilityDefinition,
  type CapabilityPermissionPort,
  type PermissionCallScope,
  type PermissionContext,
  type PermissionResourceScope,
  type PermissionScope
} from './permissions/index.js';
export {
  authorizeContexts,
  type AuthorizedContexts,
  type AuthorizedContextsRequest
} from './permissions/context.js';
export type { BuiltinToolContribution } from './types.js';
export { ownBuiltinTools } from './owned-tools.js';

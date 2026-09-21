export {
  hashPassword,
  newSessionToken,
  passwordPolicyError,
  verifyPassword,
  verifyPasswordDetailed,
  type PasswordVerification,
  PASSWORD_ITERATIONS,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH
} from './password.js';
export {
  DuplicateEmailError,
  hashSessionToken,
  normalizeEmail,
  type CreateSessionInput,
  type CreateUserInput,
  type IdentityStore,
  type SessionRecord,
  type UserRecord,
  type UserStatus
} from './store.js';
export { InMemoryIdentityStore, type InMemoryIdentityStoreOptions } from './memory.js';
export { InvalidRolesError, PgIdentityStore, type PgIdentityStoreOptions } from './pg.js';
export {
  isPbkdf2Record,
  migrateLegacyIdentity,
  restoreLegacyPasswordHashes,
  LEGACY_PASSWORD_SEED_ANCHOR,
  type LegacyMigrationReport,
  type LegacyMigrationRow,
  type LegacyPasswordRestoreReport,
  type LegacyPasswordRestoreRow
} from './legacy-migration.js';
export { LoginThrottle, type LoginAttemptInfo } from './throttle.js';
export {
  IDENTITY_ERRORS,
  IdentityService,
  type ChangePasswordResult,
  type IdentityServiceOptions,
  type LoginResult
} from './service.js';
// P01b: role/permission directory, effective-permission authority, governance.
export {
  PERMISSION_DEFINITIONS,
  ROLE_DEFINITIONS,
  ROLE_PERMISSION_GRANTS,
  TENANT_ROLE_PERMISSION_TEMPLATES,
  canonicalRoleCode,
  canAssignRoles,
  isKnownRoleCode,
  isTenantRoleTemplate,
  roleScope,
  validateRoleAssignment,
  type DirectoryTx,
  type EffectiveAccess,
  type IdentityAuditEntry,
  type IdentityAuditWriter,
  type IdentityTransactor,
  type PermissionDefinition,
  type PermissionDirectoryEntry,
  type RoleDefinition,
  type RoleDirectoryEntry,
  type RoleDirectoryStore,
  type RoleScope,
  type TenantRoleAssignmentInput,
  type TenantRoleDefinitionInput,
  type TenantStatusView
} from './role-directory.js';
export {
  AuthorizationUnavailableError,
  IdentityAuthorizationService,
  RoleAdministrationError,
  canonicalRoleList,
  type AuthorizationActor,
  type AuthorizationDecision,
  type AuthorizationQuery,
  type AuthorizationReason,
  type AuthorizationScope,
  type IdentityAuthorizationDeps,
  type RoleAdministrationKind
} from './authorization-service.js';
export {
  InMemoryIdentityAuditLog,
  InMemoryRoleDirectoryStore,
  MemoryDirectoryTx,
  MemoryIdentityTransactor,
  type DirectorySeedExtension
} from './authorization-memory.js';
// Round 22: resource-authorization permission registry (plugin.* / mcp.*) —
// the adapter contract for the plugin-platform StandardAuthority and the
// protocol-mcp InstalledMcpPolicy wiring in app.ts.
export {
  INSTALLED_MCP_ACTION_PERMISSIONS,
  MCP_OPERATION_PERMISSIONS,
  RESOURCE_PERMISSION_CODES,
  RESOURCE_PERMISSION_DEFINITIONS,
  RESOURCE_ROLE_GRANTS,
  STANDARD_ACTION_PERMISSIONS,
  combinedPermissionDefinitions,
  combinedRolePermissionGrants,
  type InstalledMcpActionName,
  type McpOperationName,
  type ResourcePermissionCode,
  type StandardActionName
} from './resource-permissions.js';
export {
  PgIdentityAuditWriter,
  PgIdentityTransactor,
  PgRoleDirectoryStore,
  type PgDirectoryTx
} from './authorization-pg.js';
export {
  IdentityAuthorizationServiceHost,
  createIdentityAuthorizationPlugin
} from './authorization-plugin.js';
// P01c: tenant service accounts — machine identities governed by api.manage.
export type {
  ServiceAccountReadQuery,
  ServiceAccountPrincipal,
  ServiceAccountAuthority
} from './service-accounts/port.js';
export type {
  ServiceAccountErrorKind,
  ServiceAccountGrant,
  ServiceAccountOwnerFact,
  ServiceAccountOwnerStatus,
  ServiceAccountRecord,
  ServiceAccountStatus,
  ServiceAccountWriteInput
} from './service-accounts/types.js';
export {
  ServiceAccountError,
  cleanScopeStrings,
  newServiceAccountId,
  normalizeServiceAccountStatus
} from './service-accounts/types.js';
export type { ServiceAccountStore } from './service-accounts/port.js';
export { InMemoryServiceAccountStore } from './service-accounts/memory.js';
export { PgServiceAccountStore } from './service-accounts/pg.js';
export { ServiceAccountService, type ServiceAccountDeps } from './service-accounts/service.js';
export {
  ServiceAccountServiceHost,
  createServiceAccountPlugin
} from './service-accounts/plugin.js';

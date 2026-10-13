export {
  TeamSpaceService,
  TeamSpaceError,
  type TeamSpaceFailure,
  type TeamSpaceView,
  type TeamMemberView
} from './team-spaces.js';
export { TeamSpaceHost, createTeamSpacesPlugin } from './team-spaces-plugin.js';
export {
  AccountParticipationService,
  ParticipationError,
  type ParticipationFailure,
  type AccountWorkContext,
  type WorkContextState
} from './account-participation.js';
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
  NotPersonalSpaceError,
  PersonalSpaceProvisionError,
  hashSessionToken,
  normalizeEmail,
  type CreatePersonalAccountInput,
  type CreateSessionInput,
  type CreateUserInput,
  type IdentityStore,
  type PurgePersonalSpaceInput,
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
  EnterpriseCodeError,
  EnterpriseCodeService,
  normalizeEnterpriseCode,
  type EnterpriseCodeFailure,
  type EnterpriseCodeRecord,
  type EnterpriseCodeServiceOptions
} from './enterprise-codes.js';
// P19 batch 40: channel identity binding plane (P01) — fidelity port of the
// legacy identity channel_binding.go / channel_access.go: short-lived
// single-use binding codes (wechat/telegram) + the durable binding table as
// the only actor-resolution authority.
export {
  CHANNEL_BINDING_CODE_TTL_MS,
  CHANNEL_BINDING_CODE_INVALID,
  CHANNEL_IDENTITY_UNBOUND,
  ChannelBindingError,
  ChannelBindingService,
  ENTERPRISE_CHANNEL_PROVIDERS,
  InMemoryChannelBindingCodeStore,
  channelBindingProvider,
  enterpriseChannelProvider,
  resolveChannelActor,
  CHANNEL_BINDING_PROVIDERS,
  type ChannelActor,
  type ChannelBindingAuditRecord,
  type ChannelBindingAuditWriter,
  type ChannelBindingCodeStore,
  type ChannelBindingErrorCode,
  type ChannelBindingProvider,
  type ChannelBindingServiceOptions,
  type ChannelBindingTenantReader,
  type ChannelBindingUserReader,
  type ChannelEnterpriseTenantReader,
  type EnterpriseChannelProvider,
  type ExternalIdentityBinding,
  type ExternalIdentityBindingRepository
} from './channel-binding.js';
export { PgExternalIdentityBindingRepository } from './channel-binding-pg.js';
export { PgChannelEnterpriseTenantReader } from './channel-enterprise-pg.js';
export {
  ACCOUNT_ERRORS,
  IDENTITY_ERRORS,
  IdentityService,
  REGISTRATION_ERRORS,
  type ChangePasswordResult,
  type IdentityServiceOptions,
  type LoginResult,
  type PurgeOwnAccountResult,
  type RegisterPersonalAccountResult
} from './service.js';
// P01b: role/permission directory, effective-permission authority, governance.
export {
  PERMISSION_DEFINITIONS,
  ROLE_DEFINITIONS,
  ROLE_PERMISSION_GRANTS,
  TENANT_ROLE_PERMISSION_TEMPLATES,
  canonicalRoleCode,
  canAssignRoles,
  isInfrastructurePermission,
  isKnownRoleCode,
  isTenantRoleTemplate,
  permissionDomain,
  roleScope,
  validateRoleAssignment,
  type DirectoryTx,
  type EffectiveAccess,
  type IdentityAuditEntry,
  type IdentityAuditWriter,
  type IdentityTransactor,
  type PermissionDefinition,
  type PermissionDirectoryEntry,
  type PermissionDomain,
  type RoleDefinition,
  type RoleDirectoryEntry,
  type RoleDirectoryStore,
  type RoleScope,
  type TenantRoleAssignmentInput,
  type TenantRoleDefinitionInput,
  type TenantKind,
  type TenantStatusView
} from './role-directory.js';
export { TENANT_KINDS } from './role-directory.js';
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

export { PersonalSpaceBusyError } from './personal-space-purge.js';
export type { PersonalSpaceDeletion } from './personal-space-purge.js';
export { OrgSyncService, OrgSyncError } from './org-sync.js';
export type { OrgSnapshot, OrgSyncInput } from './org-sync.js';
export {
  AccountIdentityService,
  AccountIdentityError,
  type AccountIdentityOptions,
  type AccountPrincipal,
  type AccountLogin
} from './account-identity.js';
export { AccountIdentityHost, createAccountIdentityPlugin } from './account-identity-plugin.js';
export {
  AccountClosureError,
  type AccountClosureBlocker,
  type AccountClosurePreview,
  type AccountClosureReceipt
} from './account-closure.js';
export {
  type AccountAuthentication,
  type IdentityAuthentication
} from './account-authentication.js';
export { readResourceIdentity, type ResourceIdentitySource, type ResourceIdentity, type ResourceIdentityMember } from './resource-identity.js';

export { LoginDeviceService, LoginDeviceError, describeLoginDevice, type LoginDeviceView, type LoginDeviceMetadata } from './login-devices.js';

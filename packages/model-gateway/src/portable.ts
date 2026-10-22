/**
 * Portable subpath entry (`@keeco/model-gateway/portable`, phase 5b
 * 2026-10-23).
 *
 * The personal model-settings slice a non-Node trusted runtime (the mobile
 * trusted-engine bundle) may load: the SAME `SqliteModelCatalogStore`
 * (providers/models/routes + catalog defaults owner) and the SAME
 * `SqliteClaimPreferencePort` (account-keyed default-model preference) the
 * desktop composition uses. No `pg`, no Node builtins in this closure — the
 * store was already Node-free; only the entry and its export wiring are new.
 * The Node barrel (`.`) keeps exporting the same objects unchanged.
 */
export { SqliteModelCatalogStore, catalogRowDeleted } from './catalog/sqlite.js';
export type {
  CatalogSqlValue,
  CatalogSqlStatement,
  CatalogSqlResult,
  CatalogSqlDatabase,
  CatalogAccountResolver
} from './catalog/sqlite.js';
export { SqliteClaimPreferencePort } from './catalog/account-preferences.js';
export type { ClaimPreferenceFact, ClaimPreferencePort } from './catalog/account-preferences.js';

// R1 round: the catalog APPLICATION SERVICE itself is portable — its Node
// dependencies were narrowed, not duplicated (service imports the pure
// protocol registry and the resolver-core split; the credential box is the
// structural SealedCredentialBox port a native keystore adapter satisfies).
// Mobile loads the SAME service and policy the desktop gateway runs.
export { ModelCatalogService } from './catalog/service.js';
export type {
  ProviderInput,
  ProviderUpdateInput,
  ModelInput,
  ProviderView,
  ModelView
} from './catalog/service.js';
export {
  TenantScopeModelAccessPolicy,
  resolveAuthorizedModel,
  modelCandidates
} from './resolver-core.js';
export type { ModelAccessPolicy, ModelPrincipal } from './resolver-core.js';
export { ProviderCredentialResolver } from './credentials.js';
export type { SealedCredentialBox } from './credentials.js';
export { CatalogError } from './catalog/types.js';
export type {
  CatalogActor,
  DiscoveredModel,
  ProviderProbePort
} from './catalog/types.js';

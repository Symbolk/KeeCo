/**
 * Portable subpath entry (`@keeco/identity/portable`, mobile
 * shared-portability slice 2026-10-22).
 *
 * The narrow, verified closure a non-Node trusted runtime (mobile trusted
 * engine bundle) may load: the SQLite account authority over its neutral
 * contracts, the injectable identity crypto port, and the identity SQLite
 * migrations. Every module reachable from here is free of Node builtins,
 * `pg` and Cordis — enforced by the bundle-closure verification script, not
 * by prose. The Node barrel (`.`) still exports everything, including these
 * same objects; this entry adds NO default crypto installation: a portable
 * host must pass `crypto` to the store (or call `setDefaultIdentityCrypto`)
 * explicitly.
 */
export {
  SqliteAccountIdentityStore,
  isUniqueViolation,
  type SqliteAccountStoreOptions,
  type SqliteOwnerDatabase,
  type SqliteOwnerResult,
  type SqliteOwnerStatement
} from './account-store-sqlite.js';
export {
  AccountIdentityError,
  type AccountPrincipal,
  type AccountLogin,
  type AccountOwnerUserView
} from './account-contract.js';
export {
  LoginDeviceError,
  describeLoginDevice,
  type LoginDeviceMetadata,
  type LoginDeviceView
} from './login-device-contract.js';
export {
  IdentityCryptoError,
  assertIdentityCryptoShape,
  setDefaultIdentityCrypto,
  requireDefaultIdentityCrypto,
  identityCryptoConformanceChecks,
  IDENTITY_CRYPTO_MEMBERS,
  type IdentityCryptoPort,
  type IdentityCryptoConformanceCheck
} from './platform-crypto.js';
export { type AccountIdentityStorePort, type AccountUseCaseMetadata } from './account-store.js';
export {
  IDENTITY_SQLITE_SCHEMA_VERSION,
  applyIdentitySqliteMigrations,
  identitySqliteSchema,
  identitySqliteSchemaV2,
  identitySqliteSchemaV3,
  identitySqliteSchemaV4,
  identitySqliteSchemaV5,
  identitySqliteSchemaV6,
  identitySqliteSchemaV7,
  type IdentitySqliteStatement
} from './sqlite-schema.js';

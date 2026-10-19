export {
  CredentialError,
  credentialKey,
  credentialKeyId,
  credentialKeyScope,
  parseCredentialKey,
  type CredentialErrorCode,
  type CredentialKey
} from './key.js';
export {
  assertGrantPayload,
  type CredentialRecordEntry,
  type CredentialRecordInfo,
  type CredentialStore,
  type OpenedCredential
} from './store.js';
export { InMemoryCredentialStore } from './memory.js';
export { PgCredentialStore } from './pg.js';
export { CredentialHost, createCredentialsPlugin } from './plugin.js';

export { SqliteCredentialStore, type CredentialOwnerDatabase } from './sqlite.js';

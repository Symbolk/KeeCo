/**
 * Portable barrel for non-Node hosts (E 批/EC-07 M2): every re-export below
 * loads zero Node builtin modules. A mobile/restricted-device host imports
 * this subpath, runs `secretsCryptoConformanceChecks()` against its own
 * crypto bridge to prove semantics, then either passes the capability per
 * instance or registers it once with `setDefaultSecretsCrypto`. No default is
 * installed here — without a capability, construction fails closed with
 * `secret_crypto_missing` instead of silently degrading.
 */
export { type SecretsErrorCode, SecretsError } from './errors.js';
export {
  assertSecretsCryptoShape,
  SECRETS_CRYPTO_MEMBERS,
  toHex,
  concatBytes,
  type SecretsCrypto
} from './crypto-port.js';
export {
  secretsCryptoConformanceChecks,
  type SecretsCryptoConformanceCheck
} from './crypto-conformance.js';
export {
  SecretsBox,
  prepareRotation,
  generateMasterKeyWith,
  setDefaultSecretsCrypto,
  DEV_FALLBACK_KEY_ID,
  type SecretsBoxOptions,
  type DecryptionInfo,
  type RotationRecord,
  type PreparedRotation
} from './secrets-box.js';
export {
  type MasterKeyState,
  type MasterKeyMaterial,
  type HostMasterKeyProvider,
  type SecretsAccessOptions,
  SecretsAccess
} from './key-provider.js';
export {
  HOST_IDENTITY_DOMAIN,
  deriveHostId,
  TrustedHostIdentity,
  type HostIdentityInfo,
  type HostWitness,
  type HostWitnessVerdict
} from './host-identity.js';

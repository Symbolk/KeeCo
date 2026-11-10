import { nodeSecretsCrypto } from './crypto-node.js';
import { setDefaultSecretsCrypto } from './secrets-box.js';
import { generateMasterKeyWith } from './secrets-box.js';

// The Node barrel installs the reference crypto capability as the process
// default, so every existing consumer keeps the frozen zero-argument
// construction (`new SecretsBox(options)`, `new SecretsAccess(provider)`)
// with identical algorithms and byte formats. Portable hosts import the
// `./portable` subpath instead, which loads no Node module.

export {
  type MasterKeyState,
  type MasterKeyMaterial,
  type HostMasterKeyProvider,
  type SecretsAccessOptions,
  SecretsAccess
} from './key-provider.js';

export { type SecretsErrorCode, SecretsError } from './errors.js';

export {
  assertSecretsCryptoShape,
  type SecretsCrypto,
  SECRETS_CRYPTO_MEMBERS
} from './crypto-port.js';

export {
  secretsCryptoConformanceChecks,
  type SecretsCryptoConformanceCheck
} from './crypto-conformance.js';

export { nodeSecretsCrypto } from './crypto-node.js';

export {
  SecretsBox,
  prepareRotation,
  setDefaultSecretsCrypto,
  DEV_FALLBACK_KEY_ID,
  type SecretsBoxOptions,
  type DecryptionInfo,
  type RotationRecord,
  type PreparedRotation
} from './secrets-box.js';

export {
  HOST_IDENTITY_DOMAIN,
  deriveHostId,
  TrustedHostIdentity,
  type HostIdentityInfo,
  type HostWitness,
  type HostWitnessVerdict
} from './host-identity.js';

/** Fresh random master key, standard base64 — for bootstrap and rotation. */
export function generateMasterKey(): string {
  return generateMasterKeyWith(nodeSecretsCrypto);
}

setDefaultSecretsCrypto(nodeSecretsCrypto);

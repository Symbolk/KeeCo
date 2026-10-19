import { createHash, randomBytes } from 'node:crypto';
import { assertIdentityCryptoShape, type IdentityCryptoPort } from './platform-crypto.js';

/**
 * Node reference implementation of the identity crypto port. The package
 * barrel installs it as the process default; `hashSessionToken` in store.ts
 * and `newSessionToken` in password.ts keep their own node:crypto calls for
 * their desktop-only consumers — this implementation exists so the injectable
 * faces (device authorization, device trust) carry provably identical
 * semantics via `identityCryptoConformanceChecks()`.
 */
export const nodeIdentityCrypto: IdentityCryptoPort = {
  sha256Hex(text) {
    return createHash('sha256').update(text, 'utf8').digest('hex');
  },
  randomUrlSafeToken() {
    return randomBytes(32).toString('base64url');
  }
};

assertIdentityCryptoShape(nodeIdentityCrypto);

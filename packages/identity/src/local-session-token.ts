import type { IdentityCryptoPort } from './platform-crypto.js';

/** The issuer selects the credential purpose. Both kinds use the host session ledger. */
export function localSessionHash(crypto: IdentityCryptoPort, token: string): string {
  const digest = crypto.sha256Hex(token);
  return token.startsWith('browser.') ? 'browser:' + digest : digest;
}

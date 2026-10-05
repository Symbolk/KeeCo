import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

/** The same SHA-256 bytes on HTTPS, localhost, and ordinary HTTP deployments. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const input = new Uint8Array(bytes);
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    return bytesToHex(new Uint8Array(await subtle.digest('SHA-256', input)));
  }
  return bytesToHex(sha256(input));
}

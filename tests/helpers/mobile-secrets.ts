import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/** Isolated test key slots. Exercises actual authenticated encryption, including
 * reopening and row AAD; never used by a product host or real provider. */
const keys = new Map<string, Buffer>();
export function mobileTestSecrets(slot: string) {
  let key = keys.get(slot);
  if (!key) {
    key = randomBytes(32);
    keys.set(slot, key);
  }
  const sealAad = (plaintext: string, aad: string): string => {
    const nonce = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', key!, nonce);
    cipher.setAAD(Buffer.from(aad));
    const bytes = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return `test-gcm.${Buffer.concat([nonce, cipher.getAuthTag(), bytes]).toString('base64')}`;
  };
  const openAad = (ref: string, aad: string): string => {
    if (!ref.startsWith('test-gcm.')) throw new Error('Unknown isolated test envelope');
    const raw = Buffer.from(ref.slice(9), 'base64');
    const cipher = createDecipheriv('aes-256-gcm', key!, raw.subarray(0, 12));
    cipher.setAAD(Buffer.from(aad));
    cipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([cipher.update(raw.subarray(28)), cipher.final()]).toString('utf8');
  };
  return {
    sealAad,
    openAad,
    seal: (value: string) => sealAad(value, ''),
    open: (value: string) => (value.startsWith('test-gcm.') ? openAad(value, '') : null),
    activeKeyId: () => 'isolated-test-slot',
    sealedByActiveKey: (value: string, aad: string) => {
      try {
        openAad(value, aad);
        return true;
      } catch {
        return false;
      }
    }
  };
}

/** Host identity settings for isolated tests; key material never leaves this helper. */
export function mobileTestOwnerOptions(slot: string) {
  const secrets = mobileTestSecrets(slot);
  return {
    deviceName: 'Isolated mobile host',
    sealer: {
      activeKeyId: async () => secrets.activeKeyId(),
      seal: async (text: string, aad?: Uint8Array) =>
        secrets.sealAad(text, Buffer.from(aad ?? []).toString('base64')),
      unseal: async (text: string, aad?: Uint8Array) =>
        secrets.openAad(text, Buffer.from(aad ?? []).toString('base64'))
    }
  };
}

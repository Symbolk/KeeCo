import { createHash, randomBytes } from 'node:crypto';
import type { LocalHostKeyChannel } from '../../apps/api/src/local-entry.js';

/** One in-memory key slot for an isolated host, reusable across that host's restarts. */
export function isolatedHostKey(): LocalHostKeyChannel {
  const key = randomBytes(32);
  const keyId = createHash('sha256').update(key).digest('hex').slice(0, 16);
  return {
    id: keyId,
    state: async () => 'available',
    current: async () => ({ keyId, key: new Uint8Array(key) }),
    historical: async () => null,
    close: async () => {}
  };
}

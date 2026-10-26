import { readFile, stat } from 'node:fs/promises';
import { createECDH } from 'node:crypto';
import webPush from 'web-push';
import type { NotificationPushSubscription } from '@keeco/contracts';

export interface WebPushConfiguration {
  subject: string;
  publicKey: string;
  privateKeyFile: string;
  privateKeyEncoding?: 'raw' | 'sealed';
}
export interface WebPushTransport {
  publicKey: string;
  send(subscription: NotificationPushSubscription, payload: string, topic: string): Promise<void>;
}

/** Browser push services only; never turn an account subscription into an arbitrary HTTP client. */
export function assertPushEndpoint(value: string): void {
  const url = new URL(value);
  const allowed = [
    'fcm.googleapis.com',
    'updates.push.services.mozilla.com',
    'web.push.apple.com',
    'webpush.push.apple.com'
  ];
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    (!allowed.includes(url.hostname) && !/^[a-z0-9-]+\.notify\.windows\.com$/.test(url.hostname))
  )
    throw new Error('push_endpoint_invalid');
}

export const notificationPushKeyAad = (publicKey: string) =>
  new TextEncoder().encode(`keeco:notification-push:v1:${publicKey}`);

export async function createWebPushTransport(
  config: WebPushConfiguration,
  cipher?: { decrypt(value: string, aad?: Uint8Array): string }
): Promise<WebPushTransport> {
  const file = await stat(config.privateKeyFile);
  if (
    !file.isFile() ||
    file.size > 4096 ||
    (process.platform !== 'win32' && (file.mode & 0o077) !== 0)
  )
    throw new Error('push_private_key_permissions');
  const saved = (await readFile(config.privateKeyFile, 'utf8')).trim();
  if (config.privateKeyEncoding === 'sealed' && !cipher)
    throw new Error('push_key_unsealer_required');
  const privateKey =
    config.privateKeyEncoding === 'sealed'
      ? cipher!.decrypt(saved, notificationPushKeyAad(config.publicKey))
      : saved;
  if (!/^[A-Za-z0-9_-]{43}$/.test(privateKey)) throw new Error('push_private_key_invalid');
  const key = createECDH('prime256v1');
  key.setPrivateKey(Buffer.from(privateKey, 'base64url'));
  if (key.getPublicKey().toString('base64url') !== config.publicKey)
    throw new Error('push_key_pair_invalid');
  return {
    publicKey: config.publicKey,
    async send(subscription, payload, topic) {
      assertPushEndpoint(subscription.endpoint);
      const { expirationTime, ...wire } = subscription;
      await webPush.sendNotification(
        { ...wire, ...(expirationTime === undefined ? {} : { expirationTime }) },
        payload,
        {
          vapidDetails: { subject: config.subject, publicKey: config.publicKey, privateKey },
          TTL: 600,
          timeout: 10_000,
          urgency: 'normal',
          topic,
          contentEncoding: 'aes128gcm'
        }
      );
    }
  };
}

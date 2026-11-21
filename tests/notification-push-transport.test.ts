import { randomBytes } from 'node:crypto';
import { SecretsBox } from '@keeco/secrets';
import { notificationPushKeyAad } from '@keeco/plugins/notifications';
import { afterEach, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import webPush from 'web-push';
import { assertPushEndpoint, createWebPushTransport } from '@keeco/plugins/notifications';
const paths: string[] = [];
afterEach(async () => {
  for (const path of paths.splice(0)) await rm(path, { force: true, recursive: true });
});
it('admits only HTTPS browser push authorities, no URL credentials, ports or suffix spoofing', () => {
  for (const url of [
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/abc',
    'https://wns2.notify.windows.com/abc'
  ])
    expect(() => assertPushEndpoint(url)).not.toThrow();
  for (const url of [
    'http://fcm.googleapis.com/',
    'https://fcm.googleapis.com.evil.test/',
    'https://user:pass@fcm.googleapis.com/',
    'https://fcm.googleapis.com:444/',
    'https://127.0.0.1/',
    'https://[::1]/',
    'https://fcm.googleapis.com/#x'
  ])
    expect(() => assertPushEndpoint(url)).toThrow();
});
it('loads restricted VAPID credentials and rejects mismatched public/private keys', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-push-key-'));
  paths.push(root);
  const pair = webPush.generateVAPIDKeys();
  const privateKeyFile = join(root, 'vapid');
  await writeFile(privateKeyFile, pair.privateKey, { mode: 0o600 });
  const config = {
    subject: 'mailto:notifications@example.test',
    publicKey: pair.publicKey,
    privateKeyFile
  };
  expect((await createWebPushTransport(config)).publicKey).toBe(pair.publicKey);
  await expect(
    createWebPushTransport({ ...config, publicKey: webPush.generateVAPIDKeys().publicKey })
  ).rejects.toThrow('push_key_pair_invalid');
});

it('loads an authenticated encrypted VAPID file without a plaintext secret or weak-key fallback', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-push-sealed-'));
  paths.push(root);
  const pair = webPush.generateVAPIDKeys(),
    cipher = new SecretsBox({
      masterKey: randomBytes(32).toString('base64'),
      allowDevFallback: false
    });
  const config = {
    subject: 'https://example.test',
    publicKey: pair.publicKey,
    privateKeyFile: join(root, 'vapid.sealed'),
    privateKeyEncoding: 'sealed' as const
  };
  await writeFile(
    config.privateKeyFile,
    cipher.encrypt(pair.privateKey, notificationPushKeyAad(pair.publicKey)),
    { mode: 0o600 }
  );
  expect((await createWebPushTransport(config, cipher)).publicKey).toBe(pair.publicKey);
  await expect(createWebPushTransport(config)).rejects.toThrow('push_key_unsealer_required');
  await expect(
    createWebPushTransport({ ...config, publicKey: webPush.generateVAPIDKeys().publicKey }, cipher)
  ).rejects.toThrow();
});

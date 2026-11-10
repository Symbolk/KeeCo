import semver from 'semver';
import { isDesktopVersion } from './version.js';
import { createPublicKey, verify } from 'node:crypto';
import type { UpdateInfo } from 'electron-updater';

export interface DesktopUpdateConfig {
  schemaVersion: 1;
  feedUrl: string;
  channel: 'stable' | 'beta';
  platform: 'darwin' | 'win32';
  arch: 'arm64' | 'x64';
  publicKey: string;
}

export function parseUpdateConfig(
  value: unknown,
  platform: string,
  arch: string
): DesktopUpdateConfig {
  const config = value as DesktopUpdateConfig | null;
  if (
    !config ||
    config.schemaVersion !== 1 ||
    config.platform !== platform ||
    config.arch !== arch ||
    !['darwin', 'win32'].includes(platform) ||
    !['arm64', 'x64'].includes(arch) ||
    !['stable', 'beta'].includes(config.channel)
  )
    throw new Error('update_configuration_invalid');
  const url = new URL(config.feedUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw new Error('update_configuration_invalid');
  if (
    typeof config.publicKey !== 'string' ||
    !/^-----BEGIN PUBLIC KEY-----\s+[A-Za-z0-9+/=\s]+-----END PUBLIC KEY-----\s*$/.test(
      config.publicKey
    )
  )
    throw new Error('update_configuration_invalid');
  const publicKey = createPublicKey(config.publicKey);
  if (publicKey.asymmetricKeyType !== 'ed25519') throw new Error('update_configuration_invalid');
  return { ...config, publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
}

/** Authenticate the exact bytes before parsing metadata. The key is bundled, never fetched. */
export function verifyUpdateFeed(raw: string, config: DesktopUpdateConfig): UpdateInfo {
  if (Buffer.byteLength(raw) > 256 * 1024) throw new Error('update_metadata_invalid');
  const envelope = JSON.parse(raw) as { payload?: unknown; signature?: unknown };
  if (typeof envelope.payload !== 'string' || typeof envelope.signature !== 'string')
    throw new Error('update_signature_invalid');
  const payload = Buffer.from(envelope.payload, 'base64');
  if (!verify(null, payload, config.publicKey, Buffer.from(envelope.signature, 'base64')))
    throw new Error('update_signature_invalid');
  const release = JSON.parse(payload.toString('utf8')) as {
    schemaVersion: number;
    platform: string;
    arch: string;
    channel: string;
    updateInfo: UpdateInfo;
  };
  const info = release.updateInfo;
  if (
    release.schemaVersion !== 1 ||
    release.platform !== config.platform ||
    release.arch !== config.arch ||
    release.channel !== config.channel ||
    !info ||
    typeof info.version !== 'string' ||
    !isDesktopVersion(info.version) ||
    (config.channel === 'stable' && semver.prerelease(info.version) !== null) ||
    !Array.isArray(info.files) ||
    !info.files.length ||
    info.files.length > 8 ||
    'packages' in info
  )
    throw new Error('update_metadata_invalid');
  const base = new URL(config.feedUrl);
  const extension = config.platform === 'darwin' ? '.zip' : '.exe';
  if (!info.files.some((file) => new URL(file.url, base).pathname.endsWith(extension)))
    throw new Error('update_metadata_invalid');
  for (const file of info.files) {
    const url = new URL(file.url, base);
    if (
      url.origin !== base.origin ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !url.pathname.startsWith('/downloads/desktop/') ||
      !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512) ||
      !Number.isSafeInteger(file.size) ||
      (file.size ?? 0) <= 0
    )
      throw new Error('update_metadata_invalid');
  }
  return info;
}

/** No cookies, credentials or redirect following; bound both response time and size. */
export async function fetchUpdateFeed(url: string): Promise<string> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(20_000),
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store'
  });
  if (!response.ok || !response.body) throw new Error('update_check_failed');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 256 * 1024) throw new Error('update_metadata_invalid');
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

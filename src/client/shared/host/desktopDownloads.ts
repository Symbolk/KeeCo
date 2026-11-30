import { desktopDownloadRoot, type DownloadPublisher } from '@keeco/contracts/download-publisher';

export function mobileInstallerUrl(
  publisher: DownloadPublisher,
  platform: DownloadPublisher['mobilePlatforms'][number]
) {
  if (!publisher.mobilePlatforms.includes(platform)) return null;
  if (platform === 'android' && publisher.androidApkPath)
    return publisher.origin + publisher.androidApkPath;
  if (platform === 'ios' && publisher.iosTestFlightUrl) return publisher.iosTestFlightUrl;
  return null;
}

export interface DesktopDownload {
  platform: 'darwin' | 'win32';
  arch: 'arm64' | 'x64';
  version: string;
  url: string;
  bytes: number;
  sha256: string;
  acceptance: string;
}

export function parseDesktopDownloads(
  value: unknown,
  publisher: DownloadPublisher
): DesktopDownload[] {
  const catalog = value as { schemaVersion?: number; downloads?: DesktopDownload[] } | null;
  if (
    !catalog ||
    catalog.schemaVersion !== 1 ||
    !Array.isArray(catalog.downloads) ||
    catalog.downloads.length > 4
  )
    throw new Error('invalid_download_catalog');
  const targets = new Set<string>();
  return catalog.downloads.map((entry) => {
    const suffix = entry.platform === 'darwin' ? `mac-${entry.arch}.dmg` : `win-${entry.arch}.exe`;
    const root = desktopDownloadRoot(publisher);
    const key = `${entry.platform}-${entry.arch}`;
    if (
      !['darwin', 'win32'].includes(entry.platform) ||
      !['arm64', 'x64'].includes(entry.arch) ||
      targets.has(key) ||
      typeof entry.version !== 'string' ||
      entry.version.length > 64 ||
      !/^[0-9a-zA-Z.+-]+$/.test(entry.version) ||
      entry.url !==
        `${root}v${entry.version}/${encodeURIComponent(`KeeCo-${entry.version}-${suffix}`)}` ||
      !/^[a-f0-9]{64}$/.test(entry.sha256) ||
      !Number.isSafeInteger(entry.bytes) ||
      entry.bytes <= 0 ||
      typeof entry.acceptance !== 'string' ||
      entry.acceptance.length > 500
    )
      throw new Error('invalid_download_catalog');
    targets.add(key);
    return entry;
  });
}

export const desktopDownloadRoot = 'https://testplatform.tlaic.ac.cn/downloads/desktop/';
export const desktopDownloadCatalogUrl = new URL(
  'channels/beta/downloads.json',
  desktopDownloadRoot
).href;

export interface DesktopDownload {
  platform: 'darwin' | 'win32';
  arch: 'arm64' | 'x64';
  version: string;
  url: string;
  bytes: number;
  sha256: string;
  acceptance: string;
}

export function parseDesktopDownloads(value: unknown): DesktopDownload[] {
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
    const url = new URL(entry.url);
    const root = new URL(desktopDownloadRoot);
    const key = `${entry.platform}-${entry.arch}`;
    if (
      !['darwin', 'win32'].includes(entry.platform) ||
      !['arm64', 'x64'].includes(entry.arch) ||
      targets.has(key) ||
      typeof entry.version !== 'string' ||
      entry.version.length > 64 ||
      url.origin !== root.origin ||
      !url.pathname.startsWith(root.pathname) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !url.pathname.endsWith(entry.platform === 'darwin' ? '.dmg' : '.exe') ||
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

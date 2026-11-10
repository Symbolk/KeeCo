import { isDesktopVersion } from './version.js';
import semver from 'semver';
import { fetchUpdateFeed } from './update-feed.js';

import {
  desktopCatalogUrl,
  desktopDownloadRoot,
  type DownloadPublisher
} from '@keeco/contracts/download-publisher';

export interface ManualRelease {
  version: string;
  url: string;
}

/** Only a host-selected installer can be opened; this does not authorize installation. */
export function selectManualRelease(
  value: unknown,
  currentVersion: string,
  platform: string,
  arch: string,
  publisher: DownloadPublisher
): ManualRelease | null {
  const catalog = value as { schemaVersion?: number; downloads?: unknown[] } | null;
  if (
    !catalog ||
    catalog.schemaVersion !== 1 ||
    !Array.isArray(catalog.downloads) ||
    catalog.downloads.length > 4 ||
    !isDesktopVersion(currentVersion)
  )
    throw new Error('update_metadata_invalid');
  const targets = new Set<string>();
  let selected: ManualRelease | null = null;
  for (const raw of catalog.downloads) {
    const item = raw as Record<string, unknown> | null;
    if (
      !item ||
      typeof item.version !== 'string' ||
      !isDesktopVersion(item.version) ||
      !['darwin', 'win32'].includes(String(item.platform)) ||
      !['arm64', 'x64'].includes(String(item.arch)) ||
      typeof item.url !== 'string' ||
      typeof item.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(item.sha256) ||
      !Number.isSafeInteger(item.bytes) ||
      Number(item.bytes) <= 0
    )
      throw new Error('update_metadata_invalid');
    const key = `${item.platform}-${item.arch}`;
    if (targets.has(key)) throw new Error('update_metadata_invalid');
    targets.add(key);
    const suffix = item.platform === 'darwin' ? `mac-${item.arch}.dmg` : `win-${item.arch}.exe`;
    const expected = `${desktopDownloadRoot(publisher)}v${item.version}/${encodeURIComponent(`KeeCo-${item.version}-${suffix}`)}`;
    if (item.url !== expected) throw new Error('update_metadata_invalid');
    if (
      item.platform === platform &&
      item.arch === arch &&
      (semver.prerelease(currentVersion) !== null || semver.prerelease(item.version) === null) &&
      semver.gt(item.version, currentVersion)
    )
      selected = { version: item.version, url: item.url };
  }
  return selected;
}

export interface ManualUpdatePort {
  check(currentVersion: string): Promise<ManualRelease | null>;
  open(url: string): Promise<void>;
}

export function manualUpdatePort(
  platform: string,
  arch: string,
  open: ManualUpdatePort['open'],
  publisher: DownloadPublisher
): ManualUpdatePort {
  return {
    check: async (currentVersion) =>
      selectManualRelease(
        JSON.parse(await fetchUpdateFeed(desktopCatalogUrl(publisher))),
        currentVersion,
        platform,
        arch,
        publisher
      ),
    open
  };
}

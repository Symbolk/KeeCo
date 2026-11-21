import { createHash, randomBytes } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, readdir, realpath, stat as fsStat, type FileHandle } from 'node:fs/promises';
import { basename, dirname, extname, join, parse, win32 } from 'node:path';
import type {
  DesktopLocalEntry,
  DesktopLocalFilePage,
  DesktopLocalFolder,
  DesktopLocalFolderChoice
} from '@keeco/contracts';

import type { FolderDecision } from './local-folder-trust.js';

const documentExtensions = new Set(
  '.txt .md .csv .tsv .pdf .docx .xlsx .pptx .odt .ods .odp .rtf .png .jpg .jpeg .gif .webp .bmp .heic .tif .tiff .mp3 .wav .m4a .mp4 .mov .webm'.split(
    ' '
  )
);

function validSegment(name: unknown): name is string {
  if (
    typeof name !== 'string' ||
    !name ||
    name === '.' ||
    name === '..' ||
    name.includes('\0') ||
    basename(name) !== name
  )
    return false;
  return (
    process.platform !== 'win32' ||
    (!/[:<>"/\\|?*]|[. ]$/u.test(name) &&
      !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(name))
  );
}

async function identifyFolder(path: string) {
  const stat = await lstat(path, { bigint: true });
  if (!stat.isDirectory() || (await realpath(path)) !== path)
    throw new Error('local_folder_changed');
  return folderIdentity(path, stat);
}

function folderIdentity(path: string, stat: BigIntStats) {
  return createHash('sha256')
    .update(JSON.stringify([path, String(stat.dev), String(stat.ino), String(stat.birthtimeNs)]))
    .digest('hex');
}

async function reference(handle: FileHandle, stat: BigIntStats) {
  // The Linux path is also usable in host tests that inject a document opener.
  const ref =
    process.platform === 'darwin'
      ? `/.vol/${stat.dev}/${stat.ino}`
      : process.platform === 'linux'
        ? `/proc/${process.pid}/fd/${handle.fd}`
        : undefined;
  if (!ref) return undefined;
  const actual = await fsStat(ref, { bigint: true }).catch(() => undefined);
  return actual?.dev === stat.dev && actual.ino === stat.ino ? ref : undefined;
}

/** A Windows drive and a UNC share each have their own root. Finder mounts
 * external volumes under /Volumes; the startup volume is browsed from /. */
export async function localVolume(path: string, platform: NodeJS.Platform = process.platform) {
  const windows = platform === 'win32';
  let root = windows ? win32.parse(path).root : '/';
  const mount = platform === 'darwin' && path.match(/^\/Volumes\/[^/]+/u)?.[0];
  if (mount) {
    const [device, parent] = await Promise.all([lstat(mount), lstat('/Volumes')]);
    if (device.dev !== parent.dev) root = mount;
  }
  return {
    volumeId: createHash('sha256')
      .update(windows ? root.toLowerCase().replace(/\\$/u, '') : root)
      .digest('hex'),
    isVolumeRoot: windows ? win32.relative(root, path) === '' : path === root
  };
}

type OpenFolder = Required<DesktopLocalFolder> & {
  path: string;
  identity: string;
  listing?: { id: string; path: string; entries: DesktopLocalEntry[] };
  release: (() => void) | undefined;
};

/** Paths come from the native chooser. Only names relative to the live handle cross IPC. */
export class LocalFiles {
  private readonly folders = new Map<string, OpenFolder>();

  constructor(
    private readonly host: {
      remembered(identity: string): boolean;
      remember(identity: string, trusted: boolean): Promise<void>;
      confirm(path: string): Promise<FolderDecision>;
      openDocument?(reference: string): Promise<string>;
      reveal(path: string): void;
    }
  ) {}

  async select(selected: string, release?: () => void): Promise<DesktopLocalFolderChoice | null> {
    try {
      const path = await realpath(selected);
      const identity = await identifyFolder(path);
      const previous = [...this.folders.values()].find((item) => item.path === path);
      if (previous?.identity === identity) {
        release?.();
        return this.view(previous);
      }
      const volume = await localVolume(path);
      const remembered = Boolean(this.host.openDocument) && this.host.remembered(identity);
      const decision = !this.host.openDocument
        ? 'browse'
        : remembered
          ? 'trust'
          : await this.host.confirm(path);
      if (decision === 'cancel') {
        release?.();
        return null;
      }
      if ((await identifyFolder(path)) !== identity) throw new Error('local_folder_changed');
      const trusted = decision === 'trust';
      if (trusted && !remembered) await this.host.remember(identity, true);
      const folder = {
        path,
        identity,
        trusted,
        token: randomBytes(24).toString('hex'),
        name: basename(path) || parse(path).root,
        parentName: basename(dirname(path)) || parse(path).root,
        ...volume,
        release
      };
      if (previous) this.close(previous.token);
      this.folders.set(folder.token, folder);
      return { ...this.view(folder), ...(previous && { replacedToken: previous.token }) };
    } catch (error) {
      release?.();
      throw error;
    }
  }

  close(token?: string) {
    if (token === undefined) {
      for (const key of this.folders.keys()) this.close(key);
      return;
    }
    const folder = this.folders.get(token);
    this.folders.delete(token);
    folder?.release?.();
  }

  private view({
    token,
    name,
    trusted,
    volumeId,
    isVolumeRoot,
    parentName
  }: OpenFolder): DesktopLocalFolder {
    return { token, name, trusted, volumeId, isVolumeRoot, parentName };
  }

  private async folder(token: string) {
    const folder = this.folders.get(token);
    if (
      !folder ||
      (await identifyFolder(folder.path)) !== folder.identity ||
      this.folders.get(token) !== folder
    )
      throw new Error('local_folder_changed');
    return folder;
  }

  async setTrust(token: string, trusted: boolean) {
    const folder = await this.folder(token);
    if (trusted && !this.host.openDocument) return this.view(folder);
    if (trusted && !folder.trusted && (await this.host.confirm(folder.path)) !== 'trust')
      return this.view(folder);
    await this.folder(token);
    await this.host.remember(folder.identity, trusted);
    folder.trusted = trusted;
    return this.view(folder);
  }

  private async resolve(token: string, segments: string[]) {
    const folder = await this.folder(token);
    if (!Array.isArray(segments) || !segments.every(validSegment))
      throw new Error('local_path_invalid');
    const path = join(folder.path, ...segments);
    // Links/junctions are visible in the list but cannot redirect an operation outside the grant.
    if ((await realpath(path)) !== path) throw new Error('local_path_link');
    return { path, folder };
  }

  async list(token: string, segments: string[]): Promise<DesktopLocalEntry[]> {
    const { path } = await this.resolve(token, segments);
    const entries = await readdir(path, { withFileTypes: true });
    await this.resolve(token, segments);
    return entries.map((entry) => {
      const name = entry.name;
      const kind = entry.isSymbolicLink()
        ? 'link'
        : entry.isDirectory()
          ? 'directory'
          : entry.isFile() && documentExtensions.has(extname(name).toLowerCase())
            ? 'document'
            : 'file';
      return { name, kind };
    });
  }

  async listPage(
    token: string,
    segments: string[],
    cursor?: NonNullable<DesktopLocalFilePage['next']>
  ): Promise<DesktopLocalFilePage> {
    const { folder, path } = await this.resolve(token, segments);
    let listing = folder.listing;
    if (cursor === undefined) {
      listing = { id: randomBytes(16).toString('hex'), path, entries: [] };
      folder.listing = listing;
      const entries = await this.list(token, segments);
      const names = new Intl.Collator(undefined, { numeric: true });
      entries.sort(
        (a, b) =>
          Number(b.kind === 'directory') - Number(a.kind === 'directory') ||
          names.compare(a.name, b.name)
      );
      listing.entries = entries;
    } else if (
      !listing ||
      !cursor ||
      listing.path !== path ||
      listing.id !== cursor.snapshot ||
      !Number.isSafeInteger(cursor.offset) ||
      cursor.offset < 0 ||
      cursor.offset >= listing.entries.length
    ) {
      throw new Error('local_listing_changed');
    }
    const offset = cursor?.offset ?? 0;
    const end = offset + 200;
    return {
      entries: listing.entries.slice(offset, end),
      next: end < listing.entries.length ? { snapshot: listing.id, offset: end } : null
    };
  }

  async open(token: string, segments: string[]): Promise<'opened' | 'revealed'> {
    if (!segments.length) throw new Error('local_path_invalid');
    const { path, folder } = await this.resolve(token, segments);
    const info = await lstat(path);
    if (!info.isFile()) throw new Error('local_file_unavailable');
    await this.resolve(token, segments);
    if (
      process.platform !== 'win32' &&
      folder.trusted &&
      this.host.openDocument &&
      documentExtensions.has(extname(path).toLowerCase())
    ) {
      const files: FileHandle[] = [];
      try {
        const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
        const root = await open(folder.path, flags | constants.O_DIRECTORY);
        files.push(root);
        let stat = await root.stat({ bigint: true });
        if (folderIdentity(folder.path, stat) !== folder.identity)
          throw new Error('local_folder_changed');
        // Resolve every component relative to a pinned directory. Darwin's file-ID
        // path also lets Launch Services open the original inode through the handoff.
        let ref = await reference(root, stat);
        for (const [index, name] of segments.entries()) {
          if (!ref) break;
          const file = await open(
            join(ref, name),
            flags | (index < segments.length - 1 ? constants.O_DIRECTORY : 0)
          );
          files.push(file);
          stat = await file.stat({ bigint: true });
          ref = await reference(file, stat);
        }
        if (ref && stat.isFile() && this.folders.get(token) === folder && folder.trusted) {
          if (await this.host.openDocument(ref)) throw new Error('local_open_failed');
          return 'opened';
        }
      } finally {
        await Promise.all(files.map((file) => file.close()));
      }
      await this.resolve(token, segments);
    }
    this.host.reveal(path);
    return 'revealed';
  }
}

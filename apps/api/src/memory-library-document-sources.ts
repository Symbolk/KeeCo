import { randomBytes } from 'node:crypto';
import { posix, win32 } from 'node:path';
import { McpBoundaryError } from '@keeco/protocol-mcp';
import type { LibraryCall } from './memory-library-tools.js';

function remotePath(value: unknown) {
  if (typeof value !== 'string') return;
  if (value.startsWith('/')) return posix;
  if (/^(?:[a-z]:\\|\\\\[^\\]+\\[^\\]+\\)/i.test(value)) return win32;
}

/** The pinned master lists profile-relative names but indexes in-place files
 * by absolute path. Never resolve a remote name on the KeeCo host. */
export async function profileDocumentSource(
  profile: unknown,
  path: string,
  uploads: string[],
  invoke: LibraryCall
): Promise<string | undefined> {
  if (
    typeof profile !== 'string' ||
    !/^[a-zA-Z0-9_.-]+$/.test(profile) ||
    ['.', '..'].includes(profile)
  )
    throw new McpBoundaryError('library_unavailable');

  // raw_file_read's basename fallback is scoped to this operation's uploads.
  // A fresh prefix avoids its earlier cwd lookup (including cwd/uploads).
  const separator = path[path.search(/[/\\]/)];
  const anchor = /^uploads[/\\]/.test(path)
    ? path
    : uploads.find(
        (file) => file.startsWith('uploads' + separator) && /\.(?:md|txt|markdown)$/i.test(file)
      );
  if (!anchor) return;
  const name = anchor.slice('uploads/'.length);
  try {
    const { path: absolute } = await invoke('raw_file_read', {
      path: '.keeco-lookup-' + randomBytes(16).toString('hex') + '/' + name,
      max_chars: 1
    });
    const fs = remotePath(absolute);
    if (
      typeof absolute !== 'string' ||
      !fs ||
      separator !== fs.sep ||
      !anchor.startsWith('uploads' + fs.sep)
    )
      return;
    const uploadsDir = fs.sep + fs.join('data', 'profiles', profile, 'uploads') + fs.sep;
    if (!absolute.endsWith(uploadsDir + name)) return;
    const prefix = absolute.slice(0, -(uploadsDir + name).length);
    // A catalog symlink can point into a nested lookalike tree inside uploads.
    if ((prefix + fs.sep).includes(uploadsDir)) return;
    return fs.join(fs.dirname(fs.dirname(absolute)), path);
  } catch (error) {
    if (!(error instanceof McpBoundaryError)) throw error;
  }
}

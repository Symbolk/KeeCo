import { randomBytes } from 'node:crypto';
import { posix, win32 } from 'node:path';
import { McpBoundaryError } from '@keeco/protocol-mcp';
import type { LibraryCall } from './memory-library-tools.js';

function remotePath(value: unknown) {
  if (typeof value !== 'string') return;
  if (value.startsWith('/')) return posix;
  if (win32.isAbsolute(value)) return win32;
}

/** The pinned master lists profile-relative names but indexes in-place files
 * by absolute path. Never resolve a remote name on the KeeCo host. */
export async function profileDocumentSource(
  profile: unknown,
  path: string,
  uploads: string[],
  invoke: LibraryCall
): Promise<string> {
  if (
    typeof profile !== 'string' ||
    !/^[a-zA-Z0-9_.-]+$/.test(profile) ||
    ['.', '..'].includes(profile)
  )
    throw new McpBoundaryError('library_unavailable');

  // Master's basename fallback is anchored in this operation's uploads directory.
  // A fresh prefix avoids its earlier cwd lookup (including cwd/uploads).
  const anchor = path.startsWith('uploads/')
    ? path
    : uploads.find((file) => /\.(?:md|txt|markdown)$/i.test(file));
  if (anchor) {
    try {
      const { path: absolute } = await invoke('raw_file_read', {
        path: '.keeco-lookup-' + randomBytes(16).toString('hex') + '/' + posix.basename(anchor),
        max_chars: 1
      });
      const fs = remotePath(absolute);
      if (
        typeof absolute === 'string' &&
        fs &&
        absolute.replaceAll('\\', '/').endsWith('/data/profiles/' + profile + '/' + anchor)
      ) {
        return fs.join(fs.dirname(fs.dirname(absolute)), path);
      }
    } catch (error) {
      if (!(error instanceof McpBoundaryError)) throw error;
    }
  }

  // A notes-only master has no uploads anchor. Its default SQL store exposes
  // its own location without reading any user table. Only accept the documented
  // per-profile layout; custom DBs must not supply a guessed source.
  const { rows } = await invoke('db_query_sql', {
    sql: "SELECT file FROM pragma_database_list WHERE name = 'main'"
  });
  const database: unknown = Array.isArray(rows) && Array.isArray(rows[0]) ? rows[0][0] : null;
  const fs = remotePath(database);
  if (
    typeof database !== 'string' ||
    !fs ||
    !database.replaceAll('\\', '/').endsWith('/storage/' + profile + '/demo.db')
  )
    throw new McpBoundaryError('library_unavailable');
  return fs.join(fs.dirname(database), '..', '..', 'data', 'profiles', profile, path);
}

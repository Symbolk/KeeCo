import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';

/** macOS can notify on metadata/access changes caused by reading a watched asset.
 * Compare content before restarting, otherwise startup reads can restart the host forever.
 */
export function developmentAssetChange(
  path: string,
  changed: () => void,
  excludeParts: readonly string[] = []
): () => void {
  let files = new Map<string, { stamp: string; digest: string }>();
  function snapshot() {
    const hash = createHash('sha256');
    const nextFiles = new Map<string, { stamp: string; digest: string }>();
    function visit(file: string, relative: string) {
      hash.update(JSON.stringify(relative));
      try {
        const stat = lstatSync(file, { bigint: true });
        if (stat.isDirectory()) {
          hash.update('directory');
          for (const name of readdirSync(file).sort()) {
            if (excludeParts.includes(name)) continue;
            visit(join(file, name), join(relative, name));
          }
        } else if (stat.isSymbolicLink()) {
          hash.update(`link:${readlinkSync(file)}`);
        } else if (stat.isFile()) {
          // macOS can notify on our own reads. Only reuse metadata there; Linux
          // can give consecutive same-size writes identical timestamps, including
          // nanoseconds, so every notification must compare the actual contents.
          const stamp = `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
          const cached = files.get(file);
          const entry =
            process.platform === 'darwin' && cached?.stamp === stamp
              ? cached
              : {
                  stamp,
                  digest: createHash('sha256').update(readFileSync(file)).digest('hex')
                };
          nextFiles.set(file, entry);
          hash.update(`file:${entry.digest}`);
        } else hash.update('other');
      } catch (cause) {
        hash.update(`unavailable:${(cause as NodeJS.ErrnoException).code ?? 'unknown'}`);
      }
    }
    visit(path, '');
    files = nextFiles;
    return hash.digest('hex');
  }
  let previous = snapshot();
  return () => {
    const next = snapshot();
    if (next === previous) return;
    previous = next;
    changed();
  };
}

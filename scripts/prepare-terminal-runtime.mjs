/** npm tarballs can lose executable mode on node-pty's macOS helper. */
import { chmod } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
const require = createRequire(import.meta.url);
if (process.platform === 'darwin') {
  let manifest;
  try {
    manifest = require.resolve('node-pty/package.json');
  } catch (error) {
    // A frontend-only workspace install does not include the backend PTY package.
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
  }
  if (manifest) {
    const root = dirname(manifest);
    await chmod(join(root, 'prebuilds', `darwin-${process.arch}`, 'spawn-helper'), 0o755);
  }
}

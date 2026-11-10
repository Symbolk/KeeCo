import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

/** Serve this checkout's client without sharing the developer's Vite or dist directory. */
export function buildBrowserClient(directory: string): void {
  execFileSync(
    process.execPath,
    [resolve('src/client/node_modules/vite/bin/vite.js'), 'build', '--outDir', directory],
    { cwd: resolve('src/client'), maxBuffer: 10 << 20, stdio: 'pipe' }
  );
}

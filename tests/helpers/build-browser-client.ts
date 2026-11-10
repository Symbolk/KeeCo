import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

/** Serve this checkout's client without sharing the developer's Vite or dist directory. */
export function buildBrowserClient(directory: string): void {
  const client = resolve('src/client');
  const fromClient = createRequire(resolve(client, 'package.json'));
  const manifest = fromClient('vite/package.json') as { bin: { vite: string } };
  const cli = resolve(dirname(fromClient.resolve('vite/package.json')), manifest.bin.vite);
  execFileSync(process.execPath, [cli, 'build', '--outDir', directory], {
    cwd: client,
    maxBuffer: 10 << 20,
    stdio: 'pipe'
  });
}

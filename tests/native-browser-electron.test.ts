import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { build } from 'esbuild';

it.skipIf(process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY)(
  'shares real Electron pages with the existing driver and application browser consumers',
  async () => {
    const electron = createRequire(import.meta.url)('electron') as string;
    const root = await mkdtemp(join(tmpdir(), 'keeco-native-browser-'));
    await mkdir(join(root, 'electron'));
    await build({
      entryPoints: [resolve('tests/fixtures/native-browser-renderer.ts')],
      bundle: true,
      platform: 'browser',
      format: 'iife',
      outfile: join(root, 'renderer.js')
    });
    const env: NodeJS.ProcessEnv = { ...process.env, KEECO_NATIVE_BROWSER_TEST_ROOT: root };
    delete env.ELECTRON_RUN_AS_NODE;
    try {
      const { stdout } = await promisify(execFile)(
        electron,
        [resolve('tests/fixtures/native-browser-electron.mjs')],
        {
          env,
          timeout: 45_000,
          killSignal: 'SIGKILL',
          maxBuffer: 1024 * 1024
        }
      ).catch((error) => {
        console.info(error.stdout);
        throw error;
      });
      expect(stdout).toContain('native-browser: same target');
      console.info(stdout.trim());
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  50_000
);

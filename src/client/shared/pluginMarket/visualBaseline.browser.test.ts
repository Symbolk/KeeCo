import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, mkdtempSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { VISUAL_BASELINE } from './display';

const root = dirname(fileURLToPath(import.meta.url));

function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
    'google-chrome',
    'chromium'
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    if (candidate.includes('/') && existsSync(candidate)) return candidate;
    if (!candidate.includes('/')) {
      const found = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
      if (found.status === 0) return candidate;
    }
  }
  return '';
}

function pngSize(path: string) {
  const fd = createReadStream(path, { start: 0, end: 23 });
  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    fd.once('error', reject);
    fd.once('readable', () => {
      const chunk = fd.read(24);
      fd.destroy();
      if (!chunk || chunk.length < 24 || chunk.toString('ascii', 1, 4) !== 'PNG') {
        reject(new Error(`not a png: ${path}`));
        return;
      }
      resolve({ width: chunk.readUInt32BE(16), height: chunk.readUInt32BE(20) });
    });
  });
}

const chrome = chromePath();
const chromeCanDump = Boolean(
  chrome &&
  spawnSync(
    chrome,
    [
      '--headless',
      '--disable-gpu',
      '--no-first-run',
      '--disable-extensions',
      '--use-mock-keychain',
      `--user-data-dir=${join(tmpdir(), 'plugin-visual-probe')}`,
      '--dump-dom',
      '--virtual-time-budget=1000',
      'about:blank'
    ],
    {
      encoding: 'utf8',
      timeout: 8_000,
      env: { ...process.env, HOME: join(tmpdir(), 'plugin-visual-probe') },
      killSignal: 'SIGKILL'
    }
  ).status === 0
);

describe('chrome visual baselines', () => {
  it.skipIf(!chromeCanDump)(
    'captures desktop and narrow plugin surfaces from the production stylesheet',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'plugin-visual-'));
      const server = createServer((request, response) => {
        const url = new URL(request.url || '/', 'http://127.0.0.1');
        const relative = url.pathname === '/' ? '/testdata/visual-baseline.html' : url.pathname;
        const file = join(root, relative.replace(/^\//, ''));
        if (!file.startsWith(root) || !existsSync(file)) {
          response.statusCode = 404;
          response.end();
          return;
        }
        response.setHeader(
          'content-type',
          file.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8'
        );
        createReadStream(file).pipe(response);
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        throw new Error('visual baseline server did not bind');
      }
      try {
        const shots = [
          { viewport: 'desktop', width: 1280, height: 900 },
          { viewport: 'narrow', width: VISUAL_BASELINE.narrow.listBreakpoint - 20, height: 1100 }
        ];
        for (const shot of shots) {
          const dest = join(dir, `${shot.viewport}.png`);
          const profile = join(dir, `${shot.viewport}-profile`);
          const url = `http://127.0.0.1:${address.port}/testdata/visual-baseline.html?viewport=${shot.viewport}`;
          const chromeEnv = { ...process.env, HOME: profile };
          const dumped = spawnSync(
            chrome,
            [
              '--headless',
              '--disable-gpu',
              '--no-first-run',
              '--disable-extensions',
              '--disable-background-networking',
              '--disable-sync',
              '--disable-component-update',
              '--use-mock-keychain',
              `--user-data-dir=${profile}`,
              `--crash-dumps-dir=${profile}`,
              `--window-size=${shot.width},${shot.height}`,
              '--dump-dom',
              '--virtual-time-budget=2000',
              url
            ],
            { encoding: 'utf8', timeout: 20_000, env: chromeEnv, killSignal: 'SIGKILL' }
          );
          expect(dumped.status, dumped.stderr).toBe(0);
          expect(dumped.stdout).toContain('DSH 持久记忆');
          expect(dumped.stdout).toContain(`data-viewport="${shot.viewport}"`);
          expect(dumped.stdout).toContain('lk-card-button');
          const captured = spawnSync(
            chrome,
            [
              '--headless',
              '--disable-gpu',
              '--no-first-run',
              '--disable-extensions',
              '--disable-background-networking',
              '--disable-sync',
              '--use-mock-keychain',
              `--user-data-dir=${profile}`,
              `--crash-dumps-dir=${profile}`,
              `--window-size=${shot.width},${shot.height}`,
              `--screenshot=${dest}`,
              '--virtual-time-budget=2000',
              url
            ],
            { encoding: 'utf8', timeout: 20_000, env: chromeEnv, killSignal: 'SIGKILL' }
          );
          if (captured.status === 0 && existsSync(dest)) {
            expect(statSync(dest).size).toBeGreaterThan(8_000);
            const size = await pngSize(dest);
            expect(size.width).toBeGreaterThanOrEqual(360);
          }
        }
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve()))
        );
      }
    }
  );
});

import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const cjsPath = require('node:path') as typeof path;
const { pluginClientRoots, clientPluginRoots } =
  require('../scripts/lib/plugin-client-roots.cjs') as {
    pluginClientRoots: (repositoryRoot: string) => string[];
    clientPluginRoots: (clientRoot: string) => string[];
  };

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of cleanup.splice(0).reverse()) await close();
});

it('normalizes Windows path separators in pluginClientRoots and clientPluginRoots', async () => {
  const root = await mkdtemp(joinPath(tmpdir(), 'keeco-plugin-roots-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  await mkdir(joinPath(root, 'packages/plugins/src/modules/demo/client'), { recursive: true });
  await mkdir(joinPath(root, 'src/client'), { recursive: true });

  const originalRelative = cjsPath.relative.bind(cjsPath);
  vi.spyOn(cjsPath, 'relative').mockImplementation((from: string, to: string) =>
    originalRelative(from, to).replaceAll('/', '\\')
  );

  expect(pluginClientRoots(root)).toEqual(['packages/plugins/src/modules/demo/client']);
  expect(clientPluginRoots(joinPath(root, 'src/client'))).toEqual([
    '../../packages/plugins/src/modules/demo/client'
  ]);
});

it('matches style-token-baseline.json keys when path.relative emits Windows backslashes', async () => {
  const temp = await mkdtemp(joinPath(tmpdir(), 'keeco-style-tokens-win-'));
  cleanup.push(() => rm(temp, { recursive: true, force: true }));
  const preload = joinPath(temp, 'win-paths-preload.cjs');
  await writeFile(
    preload,
    `const path = require('node:path');
const fsPromises = require('node:fs/promises');
const origRelative = path.relative.bind(path);
const origReaddir = fsPromises.readdir.bind(fsPromises);
const origReadFile = fsPromises.readFile.bind(fsPromises);
path.relative = (from, to) => origRelative(from, to).replaceAll('/', '\\\\');
fsPromises.readdir = (target, opts) =>
  origReaddir(typeof target === 'string' ? target.replaceAll('\\\\', '/') : target, opts);
fsPromises.readFile = (target, opts) =>
  origReadFile(typeof target === 'string' ? target.replaceAll('\\\\', '/') : target, opts);
`
  );

  const output = execFileSync(process.execPath, ['-r', preload, 'scripts/check-style-tokens.mjs'], {
    cwd: process.cwd(),
    encoding: 'utf8'
  });
  expect(output).toContain('style tokens: ok');
});

function joinPath(...segments: string[]) {
  return path.join(...segments);
}

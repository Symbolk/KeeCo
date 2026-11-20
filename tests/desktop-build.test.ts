import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, symlink, rm, lstat, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';

// @ts-expect-error plain-JS release tooling
import { materializeWorkspaceLinks } from '../scripts/release/desktop-build.mjs';

it('packages workspaces without links while preserving module URL, singleton and default exports', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-package-'));
  try {
    await mkdir(join(root, 'packages/example/dist'), { recursive: true });
    await mkdir(join(root, 'node_modules/@keeco'), { recursive: true });
    await writeFile(
      join(root, 'packages/example/package.json'),
      JSON.stringify({
        name: '@keeco/example',
        version: '0.1.0',
        type: 'module',
        exports: './dist/index.js'
      })
    );
    await writeFile(
      join(root, 'packages/example/dist/index.js'),
      'export const url = import.meta.url; export const singleton = {}; export default singleton;'
    );
    await symlink('../../packages/example', join(root, 'node_modules/@keeco/example'));
    await materializeWorkspaceLinks(root, {
      packages: {
        'node_modules/@keeco/example': { link: true, resolved: 'packages/example' }
      }
    });
    expect((await lstat(join(root, 'node_modules/@keeco/example'))).isSymbolicLink()).toBe(false);
    const check = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import assert from 'node:assert/strict';
       import value, { singleton, url } from '@keeco/example';
       import original from './packages/example/dist/index.js';
       assert.equal(value, original); assert.equal(singleton, original);
       assert.ok(url.endsWith('/packages/example/dist/index.js'));`
      ],
      { cwd: root, encoding: 'utf8' }
    );
    expect(check.stderr).toBe('');
    expect(check.status).toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.each([
  'builtin/meeting-agenda/occurrences',
  'builtin/whiteboard/model',
  'builtin/connections/feishu/authorization-url'
])('resolves %s without TypeScript sources in the desktop package', async (subpath) => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-plugin-export-'));
  try {
    const plugin = join(root, 'node_modules/@keeco/plugins');
    const compiled = `dist/${subpath.replace(/^builtin\//, 'modules/')}.js`;
    await mkdir(dirname(join(plugin, compiled)), { recursive: true });
    await copyFile(
      new URL('../packages/plugins/package.json', import.meta.url),
      join(plugin, 'package.json')
    );
    await copyFile(
      new URL(`../packages/plugins/${compiled}`, import.meta.url),
      join(plugin, compiled)
    );
    const check = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import assert from 'node:assert/strict';
         import { accessSync } from 'node:fs';
         const target = import.meta.resolve(${JSON.stringify(`@keeco/plugins/${subpath}`)});
         accessSync(new URL(target));
         assert.ok(target.endsWith(${JSON.stringify(`/${compiled}`)}), target);`
      ],
      { cwd: root, encoding: 'utf8' }
    );
    expect(check.stderr).toBe('');
    expect(check.status).toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

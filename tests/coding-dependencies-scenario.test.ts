import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import {
  dependencyProject,
  dependencyIndependentCheck
} from '../scripts/acceptance/coding-dependencies-scenario.js';
import { dependencySolution } from './fixtures/coding-dependencies-solution.js';

// Verifies the verifier using local pinned packages, not a claim of model or download success.
it('rejects the baseline and a partial repair, and accepts the complete dependency scenario', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-dependency-verifier-'));
  const exec = promisify(execFile);
  const write = async (files: Record<string, string>) => {
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), content);
    }
  };
  try {
    await write(dependencyProject);
    await symlink(resolve('node_modules'), join(root, 'node_modules'), 'dir');
    for (const [name, version] of [
      ['typescript', '5.9.3'],
      ['yaml', '2.9.1']
    ])
      expect(
        JSON.parse(await readFile(resolve('node_modules', name!, 'package.json'), 'utf8')).version
      ).toBe(version);
    const run = () => exec('npm', ['test'], { cwd: root, timeout: 15000 });
    await expect(run()).rejects.toMatchObject({ code: 1 });
    await write(dependencySolution);
    await expect(run()).resolves.toMatchObject({ stderr: '' });
    const heldOut = () =>
      exec(process.execPath, ['--input-type=module', '-e', dependencyIndependentCheck], {
        cwd: root,
        timeout: 15000
      });
    await expect(heldOut()).resolves.toMatchObject({
      stdout: expect.stringContaining('64 graphs')
    });
    // A repair which passes the visible test but treats explicit null as absent must fail held-out checks.
    await write({
      'src/config.ts': dependencySolution['src/config.ts']!.replace(
        'item.needs === undefined ? [] : item.needs',
        'item.needs ?? []'
      )
    });
    await expect(run()).resolves.toMatchObject({ stderr: '' });
    await expect(heldOut()).rejects.toMatchObject({ code: 1 });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60000);

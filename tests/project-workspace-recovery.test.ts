import { afterEach, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink, link } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ProjectWorkspaceRecovery } from '../packages/execution-plane/src/project-workspace-recovery.js';
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'keeco-recovery-'));
  roots.push(root);
  const directory = path.join(root, 'workspace');
  await mkdir(directory);
  const create = () =>
    new ProjectWorkspaceRecovery(directory, async (target) => {
      if (target !== directory && !target.startsWith(directory + path.sep))
        throw new Error('outside');
    });
  return { root, directory, create, recovery: create() };
}
it('retains pending results over restart, rejects stale observations and clears only the selected subtree', async () => {
  const { directory, create, recovery } = await fixture();
  await mkdir(path.join(directory, 'folder'));
  await writeFile(path.join(directory, 'folder/a.txt'), 'first');
  await writeFile(path.join(directory, 'other.txt'), 'other');
  await recovery.capture([
    { path: 'folder', reason: 'changed' },
    { path: 'folder/a.txt', reason: 'child' },
    { path: 'other.txt', reason: 'changed' }
  ]);
  const restarted = create();
  await expect(restarted.requireResolved()).rejects.toMatchObject({ code: 'project_conflict' });
  const review = await restarted.review();
  expect(review.entries.map((entry) => entry.path)).toEqual([
    'folder',
    'folder/a.txt',
    'other.txt'
  ]);
  await writeFile(path.join(directory, 'folder/a.txt'), 'changed');
  await expect(restarted.discard('folder', review.revision)).rejects.toMatchObject({
    code: 'project_file_version_conflict'
  });
  expect((await restarted.bytes('folder/a.txt')).toString()).toBe('changed');
  await restarted.discard('folder', (await restarted.review()).revision);
  expect(await readFile(path.join(directory, 'other.txt'), 'utf8')).toBe('other');
  expect((await restarted.review()).entries.map((entry) => entry.path)).toEqual(['other.txt']);
  await restarted.discard('other.txt', (await restarted.review()).revision);
  await expect(restarted.requireResolved()).resolves.toBeUndefined();
});
it('does not read symlink or hardlink targets and normalizes an unsafe ancestor to the link node', async () => {
  const { root, directory, recovery } = await fixture();
  await mkdir(path.join(root, 'outside'));
  await writeFile(path.join(root, 'outside/secret.txt'), 'canary');
  await symlink(path.join(root, 'outside'), path.join(directory, 'linked'));
  await link(path.join(root, 'outside/secret.txt'), path.join(directory, 'hard.txt'));
  await recovery.capture([
    { path: 'linked/secret.txt', reason: 'unsafe' },
    { path: 'hard.txt', reason: 'unsafe' }
  ]);
  const review = await recovery.review();
  expect(review.entries).toHaveLength(2);
  expect(review.entries.every((entry) => entry.kind === 'unsupported')).toBe(true);
  await expect(recovery.bytes('linked')).rejects.toMatchObject({
    code: 'project_file_invalid_path'
  });
  await expect(recovery.bytes('hard.txt')).rejects.toMatchObject({
    code: 'project_file_invalid_path'
  });
  await recovery.discard('linked', review.revision);
  await recovery.discard('hard.txt', (await recovery.review()).revision);
  expect(await readFile(path.join(root, 'outside/secret.txt'), 'utf8')).toBe('canary');
});
it('bounds import bytes while preserving larger results for explicit download', async () => {
  const { directory, recovery } = await fixture();
  const bytes = Buffer.alloc(1_048_577, 42);
  await writeFile(path.join(directory, 'large.bin'), bytes);
  await recovery.capture([{ path: 'large.bin', reason: 'large' }]);
  await expect(recovery.bytes('large.bin')).rejects.toMatchObject({
    code: 'project_file_too_large'
  });
  expect(await recovery.bytes('large.bin', 33_554_432)).toEqual(bytes);
  await expect(recovery.bytes('unknown.bin')).rejects.toMatchObject({
    code: 'project_file_not_found'
  });
  expect(await readFile(path.join(directory, 'large.bin'))).toEqual(bytes);
});

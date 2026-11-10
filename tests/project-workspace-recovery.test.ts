import { createHash } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink, link } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ProjectWorkspaceRecovery } from '../packages/execution-plane/src/project-workspace-recovery.js';
import { WORKSPACE_IGNORED_ENTRIES } from '../packages/execution-plane/src/project-workspace-paths.js';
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

it('recovers changed, new, deleted and replaced nodes after restart without changing project files', async () => {
  const { root, directory, recovery, create } = await fixture();
  const digest = (value: string) => createHash('sha256').update(value).digest('hex');
  await recovery.beginExecution({
    'same.txt': { digest: digest('same') },
    'edited.txt': { digest: digest('base') },
    'gone.txt': { digest: digest('gone') },
    folder: { kind: 'directory' },
    'folder/a.txt': { digest: digest('base') }
  });
  await writeFile(path.join(directory, 'same.txt'), 'same');
  await writeFile(path.join(directory, 'edited.txt'), 'output');
  await mkdir(path.join(directory, 'new-empty'));
  await mkdir(path.join(directory, '.git'));
  await writeFile(path.join(directory, '.git/config'), 'ignored');
  await writeFile(path.join(root, 'outside.txt'), 'canary');
  await symlink(root, path.join(directory, 'folder'));
  const restarted = create();
  await restarted.recoverExecution((name) => name === '.git');
  expect(await restarted.hasExecution()).toBe(false);
  const review = await restarted.review();
  expect(review.entries.map((entry) => [entry.path, entry.kind])).toEqual(
    expect.arrayContaining([
      ['edited.txt', 'file'],
      ['gone.txt', 'missing'],
      ['new-empty', 'directory'],
      ['folder', 'unsupported']
    ])
  );
  expect(review.entries).toHaveLength(4);
  expect(await readFile(path.join(directory, 'edited.txt'), 'utf8')).toBe('output');
  expect(await readFile(path.join(root, 'outside.txt'), 'utf8')).toBe('canary');
  await expect(restarted.requireResolved()).rejects.toMatchObject({ code: 'project_conflict' });
});
it('retains the execution baseline when recovery publication fails and retries without losing output', async () => {
  const { directory, recovery, create } = await fixture();
  await recovery.beginExecution({});
  await writeFile(path.join(directory, 'new.txt'), 'output');
  await mkdir(`${directory}.recovery.json.tmp`);
  await expect(recovery.recoverExecution(() => false)).rejects.toThrow();
  expect(await recovery.hasExecution()).toBe(true);
  await rm(`${directory}.recovery.json.tmp`, { recursive: true });
  await create().recoverExecution(() => false);
  expect((await recovery.review()).entries.map((entry) => entry.path)).toEqual(['new.txt']);
  expect(await recovery.hasExecution()).toBe(false);
});
it('recovers managed changes inside excluded directories without capturing generated siblings or internal control files', async () => {
  const { directory, recovery, create } = await fixture();
  const digest = (text: string) => createHash('sha256').update(text).digest('hex');
  await recovery.beginExecution({
    '.vscode': { kind: 'directory' },
    '.vscode/settings.json': { digest: digest('original settings') },
    '.vscode/gone.json': { digest: digest('deleted') },
    '.vscode/same.json': { digest: digest('same') },
    '.git': { kind: 'directory' },
    '.git/config': { digest: digest('must never be synchronized') }
  });
  await mkdir(path.join(directory, '.vscode'));
  await writeFile(path.join(directory, '.vscode/settings.json'), 'command result');
  await writeFile(path.join(directory, '.vscode/same.json'), 'same');
  await writeFile(path.join(directory, '.vscode/generated.json'), 'unmanaged');
  await mkdir(path.join(directory, '.git'));
  await writeFile(path.join(directory, '.git/config'), 'internal change');
  await mkdir(path.join(directory, 'build'));
  await writeFile(path.join(directory, 'build/cache'), 'unmanaged');
  const restarted = create();
  await restarted.recoverExecution((name) => WORKSPACE_IGNORED_ENTRIES.has(name));
  expect((await restarted.review()).entries.map((entry) => entry.path).sort()).toEqual([
    '.vscode/gone.json',
    '.vscode/settings.json'
  ]);
  expect((await restarted.bytes('.vscode/settings.json')).toString()).toBe('command result');
  await expect(restarted.requireResolved()).rejects.toMatchObject({ code: 'project_conflict' });
  expect(await readFile(path.join(directory, '.git/config'), 'utf8')).toBe('internal change');
});
it('clears an interrupted read without inventing a file conflict', async () => {
  const { directory, recovery } = await fixture();
  await writeFile(path.join(directory, 'same.txt'), 'same');
  await recovery.beginExecution({
    'same.txt': { digest: createHash('sha256').update('same').digest('hex') }
  });
  await recovery.recoverExecution(() => false);
  expect(await recovery.hasExecution()).toBe(false);
  expect(await recovery.hasPending()).toBe(false);
});
it('includes newly tracked files under excluded roots after an interrupted Git operation', async () => {
  const { directory, recovery } = await fixture();
  await recovery.beginExecution({});
  await mkdir(path.join(directory, 'build'));
  await writeFile(path.join(directory, 'build/recipe.sh'), 'new tracked file');
  await writeFile(path.join(directory, 'build/cache.bin'), 'unmanaged');
  await recovery.recoverExecution((name) => WORKSPACE_IGNORED_ENTRIES.has(name), undefined, [
    'build/recipe.sh'
  ]);
  expect((await recovery.review()).entries.map((entry) => entry.path)).toEqual(['build/recipe.sh']);
  expect((await recovery.bytes('build/recipe.sh')).toString()).toBe('new tracked file');
});

it('keeps an unscanned subtree pending when an interrupted workspace exceeds the scan bound', async () => {
  const { directory, recovery } = await fixture();
  await mkdir(path.join(directory, 'many'));
  const baseline: Record<string, { kind: 'directory' } | { digest: string }> = {
    many: { kind: 'directory' }
  };
  const digest = createHash('sha256').update('').digest('hex');
  for (let offset = 0; offset < 5001; offset += 100) {
    await Promise.all(
      Array.from({ length: Math.min(100, 5001 - offset) }, async (_, index) => {
        const relative = `many/${String(offset + index).padStart(5, '0')}.txt`;
        baseline[relative] = { digest };
        await writeFile(path.join(directory, relative), '');
      })
    );
  }
  await recovery.beginExecution(baseline);
  await writeFile(path.join(directory, 'many/05000.txt'), 'late output');
  await recovery.recoverExecution(() => false);
  const review = await recovery.review();
  expect(review.truncated).toBe(true);
  expect(review.entries[0]?.path).toBe('many');
  await expect(recovery.discard('many', review.revision)).rejects.toMatchObject({
    code: 'project_conflict'
  });
  expect(await readFile(path.join(directory, 'many/05000.txt'), 'utf8')).toBe('late output');
}, 20000);

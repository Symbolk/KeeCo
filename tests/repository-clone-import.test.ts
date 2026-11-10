import { chmod, mkdtemp, mkdir, writeFile, rm, symlink, link } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';
import { readRepositoryCloneImport } from '@keeco/execution-plane';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-clone-import-'));
  // macOS tmpdir can contain a symbolic /var prefix.
  const { realpath } = await import('node:fs/promises');
  const directory = await realpath(root);
  roots.push(directory);
  return directory;
}
it('imports text, binary, empty directories and executable modes without cataloging Git metadata', async () => {
  const root = await fixture();
  await mkdir(join(root, '.git'));
  await writeFile(join(root, '.git', 'config'), 'not a project file');
  await mkdir(join(root, 'empty'));
  await mkdir(join(root, 'src'));
  await writeFile(join(root, 'src', 'run.sh'), '#!/bin/sh\necho ok\n');
  await chmod(join(root, 'src', 'run.sh'), 0o755);
  await writeFile(join(root, 'image.bin'), Buffer.from([0, 255, 1]));
  const snapshot = await readRepositoryCloneImport(root, new AbortController().signal);
  expect(snapshot.nodes.map((node) => node.path)).toEqual([
    'repository',
    'repository/empty',
    'repository/image.bin',
    'repository/src',
    'repository/src/run.sh'
  ]);
  expect(snapshot.nodes.at(-1)?.mode).toBe(0o755);
  expect(snapshot.nodes.find((node) => node.path.endsWith('image.bin'))?.content).toEqual(
    Buffer.from([0, 255, 1])
  );
});
it.each(['symbolic', 'hard'] as const)(
  'rejects %s links without importing their target bytes',
  async (kind) => {
    const root = await fixture(),
      outside = await fixture();
    await writeFile(join(outside, 'secret'), 'outside data');
    await (kind === 'symbolic' ? symlink : link)(join(outside, 'secret'), join(root, 'link'));
    await expect(
      readRepositoryCloneImport(root, new AbortController().signal)
    ).rejects.toMatchObject({ code: 'project_file_invalid_path' });
  }
);
it.each(['.keeco', '.gitmodules'])(
  'does not silently omit unsupported workspace content %s',
  async (name) => {
    const root = await fixture();
    await writeFile(join(root, name), 'preserve me');
    await expect(readRepositoryCloneImport(root, new AbortController().signal)).rejects.toThrow(
      '下载内容已保留'
    );
  }
);
it('rejects oversized files before reading them and honors cancellation', async () => {
  const root = await fixture();
  await writeFile(join(root, 'large.bin'), Buffer.alloc(1_048_577));
  await expect(readRepositoryCloneImport(root, new AbortController().signal)).rejects.toMatchObject(
    { code: 'project_file_too_large' }
  );
  const stop = new AbortController();
  stop.abort();
  await expect(readRepositoryCloneImport(root, stop.signal)).rejects.toThrow();
});

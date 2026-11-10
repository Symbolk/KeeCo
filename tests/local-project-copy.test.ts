import { mkdtemp, mkdir, writeFile, readFile, rm, lstat, symlink, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { LocalCodeTree } from '../packages/plugins/src/builtin/project-files/local-tree.js';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-copy-tree-'));
  roots.push(root);
  await mkdir(join(root, 'src/empty'), { recursive: true });
  await writeFile(join(root, 'src/a.bin'), Buffer.from([0, 255, 42]));
  await chmod(join(root, 'src/a.bin'), 0o751);
  await writeFile(join(root, 'src/b.txt'), 'source');
  const port = {
    path: vi.fn(async (_access: unknown, path: string) => join(root, path)),
    allowed: (path: string) => !path.split('/').includes('.env'),
    bytes: async (_access: unknown, path: string) => ({ bytes: await readFile(join(root, path)) }),
    copying: vi.fn(async () => {}),
    moving: async () => {},
    removed: async () => {}
  };
  const tree = new LocalCodeTree({ path: root, validate: async () => {} }, port);
  const revision = (await tree.observe('src')).revision;
  return {
    root,
    tree,
    port,
    input: { path: 'src', destination: 'copy', expectedRevision: revision }
  };
}
it('copies binary bytes, empty folders and executable modes without changing source observations', async () => {
  const f = await fixture();
  expect(await f.tree.copy(f.input)).toEqual({
    source: 'src',
    destination: 'copy',
    kind: 'directory'
  });
  expect(await readFile(join(f.root, 'copy/a.bin'))).toEqual(Buffer.from([0, 255, 42]));
  expect((await lstat(join(f.root, 'copy/empty'))).isDirectory()).toBe(true);
  if (process.platform !== 'win32')
    expect((await lstat(join(f.root, 'copy/a.bin'))).mode & 0o777).toBe(0o751);
  expect((await f.tree.observe('src')).revision).toBe(f.input.expectedRevision);
  await expect(f.tree.copy(f.input)).rejects.toThrow('已存在');
  await expect(f.tree.copy({ ...f.input, destination: 'src/child' })).rejects.toThrow('自身内部');
});
it('rejects a source changed after review before creating the destination', async () => {
  const f = await fixture();
  f.port.copying.mockImplementation(async () => {
    await writeFile(join(f.root, 'src/b.txt'), 'changed');
  });
  await expect(f.tree.copy(f.input)).rejects.toThrow('已变化');
  await expect(lstat(join(f.root, 'copy'))).rejects.toMatchObject({ code: 'ENOENT' });
});
it('never replaces a destination created during source revalidation', async () => {
  const f = await fixture();
  f.port.copying.mockImplementation(async () => {
    await mkdir(join(f.root, 'copy'));
    await writeFile(join(f.root, 'copy/other'), 'keep');
  });
  await expect(f.tree.copy(f.input)).rejects.toMatchObject({ code: 'EEXIST' });
  expect(await readFile(join(f.root, 'copy/other'), 'utf8')).toBe('keep');
  await expect(lstat(join(f.root, 'copy/a.bin'))).rejects.toMatchObject({ code: 'ENOENT' });
});
it('retains partial output with an explicit error while leaving source bytes unchanged', async () => {
  const f = await fixture();
  f.port.path.mockImplementation(async (_access, path) => {
    if (path === 'copy/b.txt') throw new Error('write unavailable');
    return join(f.root, path);
  });
  await expect(f.tree.copy(f.input)).rejects.toThrow('已创建的内容已保留');
  expect(await readFile(join(f.root, 'copy/a.bin'))).toEqual(
    await readFile(join(f.root, 'src/a.bin'))
  );
  expect(await readFile(join(f.root, 'src/b.txt'), 'utf8')).toBe('source');
});
it('refuses protected children and symbolic links instead of silently omitting them', async () => {
  const f = await fixture();
  await writeFile(join(f.root, 'src/.env'), 'fixture');
  await expect(f.tree.observe('src')).rejects.toThrow('受保护');
  await rm(join(f.root, 'src/.env'));
  await symlink(join(f.root, 'src/b.txt'), join(f.root, 'src/link'));
  await expect(f.tree.observe('src')).rejects.toThrow('符号链接');
});

import { mkdtemp, realpath, rm, writeFile, symlink, link, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
  fileSnapshot,
  prepareFilePermission
} from '../packages/plugins/src/modules/external-agents/file-permission.js';

const roots: string[] = [];
async function world() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-file-permission-')));
  roots.push(root);
  const workspace = join(root, 'work');
  await mkdir(workspace);
  return { root, workspace };
}
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
it('previews an exact creation and invalidates it when the file appears during approval', async () => {
  const { workspace } = await world();
  const request = await prepareFilePermission(workspace, 'Write', {
    file_path: 'code.ts',
    content: 'const n = 1;\n'
  });
  expect(request).toMatchObject({
    content: null,
    after: 'const n = 1;\n',
    relativePath: 'code.ts'
  });
  expect(await request!.unchanged()).toBe(true);
  await writeFile(join(workspace, 'code.ts'), 'user changes');
  expect(await request!.unchanged()).toBe(false);
});
it('requires a unique edit or explicit replace_all and checks the original content again', async () => {
  const { workspace } = await world();
  await writeFile(join(workspace, 'code.ts'), 'one one');
  const input = { file_path: 'code.ts', old_string: 'one', new_string: 'two' };
  expect(await prepareFilePermission(workspace, 'Edit', input)).toBeNull();
  const request = await prepareFilePermission(workspace, 'Edit', { ...input, replace_all: true });
  expect(request?.after).toBe('two two');
  await writeFile(join(workspace, 'code.ts'), 'one other');
  expect(await request!.unchanged()).toBe(false);
});
it('rejects escaping paths, symlink parents, hardlinks and control directories', async () => {
  const { root, workspace } = await world();
  await writeFile(join(root, 'outside'), 'private');
  await symlink(root, join(workspace, 'linked'));
  await link(join(root, 'outside'), join(workspace, 'hard'));
  for (const path of [
    '../outside',
    join(root, 'outside'),
    'linked/outside',
    'hard',
    '.git/config',
    '.claude/settings.json'
  ])
    await expect(fileSnapshot(workspace, path)).rejects.toThrow('scope_denied');
});
it('rejects unsupported effects, ambiguous paths, binary and oversized previews', async () => {
  const { workspace } = await world();
  expect(await prepareFilePermission(workspace, 'Bash', { command: 'echo nope' })).toBeNull();
  expect(
    await prepareFilePermission(workspace, 'Write', { file_path: 'a', path: 'b', content: '' })
  ).toBeNull();
  expect(
    await prepareFilePermission(workspace, 'Write', { path: 'a', content: '', executable: true })
  ).toBeNull();
  expect(
    await prepareFilePermission(workspace, 'Write', { path: 'a', content: 'x'.repeat(65537) })
  ).toBeNull();
  await writeFile(join(workspace, 'binary'), Buffer.from([255, 0]));
  await expect(fileSnapshot(workspace, 'binary')).rejects.toThrow('preview_limit');
});

import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  lstatSync,
  rmSync,
  utimesSync,
  renameSync
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { developmentAssetChange } from '../scripts/dev-asset-change.js';

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, lstatSync: vi.fn(fs.lstatSync) };
});

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
afterEach(() => vi.resetAllMocks());
function world() {
  const root = mkdtempSync(join(tmpdir(), 'keeco-dev-assets-'));
  roots.push(root);
  const file = join(root, 'asset.txt');
  writeFileSync(file, 'initial');
  return { root, file };
}
it.runIf(process.platform !== 'darwin')(
  'detects same-size edits when the filesystem reports identical timestamps',
  () => {
    const { file } = world();
    const stat = lstatSync(file, { bigint: true });
    vi.mocked(lstatSync).mockReturnValue(stat);
    const restart = vi.fn();
    const notify = developmentAssetChange(file, restart);
    writeFileSync(file, 'changed');
    notify();
    notify();
    expect(restart).toHaveBeenCalledTimes(1);
  }
);
it('ignores startup reads and metadata-only notifications but detects actual edits', () => {
  const { file } = world();
  const restart = vi.fn(),
    notify = developmentAssetChange(file, restart);
  readFileSync(file);
  utimesSync(file, new Date(), new Date());
  notify();
  notify();
  expect(restart).not.toHaveBeenCalled();
  writeFileSync(file, 'changed');
  notify();
  notify();
  expect(restart).toHaveBeenCalledTimes(1);
});
it('ignores excluded directories whether churned, created or removed', () => {
  const { root } = world();
  const cache = join(root, '.docusaurus');
  mkdirSync(cache);
  writeFileSync(join(cache, 'manifest.json'), 'one');
  const restart = vi.fn(),
    notify = developmentAssetChange(root, restart, ['.docusaurus', 'build']);
  writeFileSync(join(cache, 'manifest.json'), 'two');
  notify();
  mkdirSync(join(root, 'build'));
  writeFileSync(join(root, 'build', 'out.js'), 'x');
  notify();
  rmSync(cache, { recursive: true, force: true });
  notify();
  expect(restart).not.toHaveBeenCalled();
  writeFileSync(join(root, 'asset.txt'), 'changed');
  notify();
  expect(restart).toHaveBeenCalledTimes(1);
});
it('ignores excluded names at any depth but still detects siblings', () => {
  const { root } = world();
  const section = join(root, 'content');
  mkdirSync(section);
  writeFileSync(join(section, 'doc.md'), 'one');
  const restart = vi.fn(),
    notify = developmentAssetChange(root, restart, ['node_modules']);
  const vendor = join(section, 'node_modules');
  mkdirSync(join(vendor, 'pkg'), { recursive: true });
  writeFileSync(join(vendor, 'pkg', 'index.js'), 'x');
  notify();
  expect(restart).not.toHaveBeenCalled();
  writeFileSync(join(section, 'doc.md'), 'two');
  notify();
  expect(restart).toHaveBeenCalledTimes(1);
});
it('detects nested creation, rename and deletion without duplicate restarts', () => {
  const { root, file } = world();
  const restart = vi.fn(),
    notify = developmentAssetChange(root, restart);
  const nested = join(root, 'nested');
  mkdirSync(nested);
  writeFileSync(join(nested, 'skill.md'), 'content');
  notify();
  renameSync(file, join(root, 'renamed.txt'));
  notify();
  rmSync(nested, { recursive: true });
  notify();
  notify();
  expect(restart).toHaveBeenCalledTimes(3);
});

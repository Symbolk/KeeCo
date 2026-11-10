import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  utimesSync,
  renameSync
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { developmentAssetChange } from '../scripts/dev-asset-change.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
function world() {
  const root = mkdtempSync(join(tmpdir(), 'keeco-dev-assets-'));
  roots.push(root);
  const file = join(root, 'asset.txt');
  writeFileSync(file, 'initial');
  return { root, file };
}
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

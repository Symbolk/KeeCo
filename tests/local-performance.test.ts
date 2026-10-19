import { expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { resolvePersonalDataRoot } from '@keeco/storage/local';
import { createLocalPerformanceReader } from '../apps/api/src/local-performance.js';

it('measures the actual data volume, excludes symlinks and caches directory scans', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-performance-'));
  try {
    const data = join(root, 'data');
    await mkdir(data);
    await writeFile(join(data, 'session'), Buffer.alloc(1024));
    await writeFile(join(root, 'outside'), Buffer.alloc(2048));
    await symlink(join(root, 'outside'), join(data, 'link'));
    const read = createLocalPerformanceReader(resolvePersonalDataRoot(data));
    const result = await read();
    expect(result.storage).toMatchObject({ bytes: 1024, incomplete: false });
    expect(result.memoryBytes).toBeGreaterThan(0);
    expect(result.disk!.totalBytes).toBeGreaterThanOrEqual(result.disk!.freeBytes);
    await writeFile(join(data, 'new-file'), Buffer.alloc(4096));
    expect((await read()).storage).toEqual(result.storage);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

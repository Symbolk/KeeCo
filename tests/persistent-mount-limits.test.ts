import { it, expect } from 'vitest';
import { mkdtemp, rm, statfs } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertPersistentMountLimits } from '@keeco/storage';
it('refuses a missing bounded mount instead of accepting the larger parent filesystem', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-mount-'));
  try {
    await expect(
      assertPersistentMountLimits([{ directory, maxBytes: 1024, maxInodes: 1 }])
    ).rejects.toThrow('persistent_mount_quota_missing');
    const info = await statfs(directory);
    const check = assertPersistentMountLimits([
      { directory, maxBytes: info.blocks * info.bsize, maxInodes: Math.max(1, info.files) }
    ]);
    // Filesystems without a finite inode bound cannot prove this quota.
    if (info.files <= 0) await expect(check).rejects.toThrow('persistent_mount_quota_missing');
    else await check;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

import { realpath, stat, statfs } from 'node:fs/promises';

export interface PersistentMountLimit {
  directory: string;
  maxBytes: number;
  maxInodes: number;
}
/** Fails closed after reboot if a bounded filesystem was not mounted. Logical
 * application counters cannot prove that arbitrary bind-mount writes are capped. */
export async function assertPersistentMountLimits(
  limits: readonly PersistentMountLimit[]
): Promise<void> {
  for (const limit of limits) {
    if (
      !Number.isSafeInteger(limit.maxBytes) ||
      limit.maxBytes <= 0 ||
      !Number.isSafeInteger(limit.maxInodes) ||
      limit.maxInodes <= 0
    )
      throw new Error('persistent_mount_limit_invalid');
    const path = await realpath(limit.directory);
    if (!(await stat(path)).isDirectory()) throw new Error('persistent_mount_not_directory');
    const fs = await statfs(path, { bigint: true });
    if (
      fs.blocks * fs.bsize > BigInt(limit.maxBytes) ||
      fs.files > BigInt(limit.maxInodes) ||
      fs.files <= 0n
    )
      throw new Error('persistent_mount_quota_missing');
  }
}

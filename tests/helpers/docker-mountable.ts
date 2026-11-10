import { mkdirSync, mkdtempSync } from 'node:fs';
import { resolve } from 'node:path';

/** Allocate a per-test directory on a path the configured Docker daemon can bind-mount. */
export function mkDockerMountableDir(prefix: string): string {
  const shared = resolve(process.env.KEECO_TEST_DOCKER_MOUNT_ROOT ?? '.local/project-runtime');
  mkdirSync(shared, { recursive: true });
  return mkdtempSync(resolve(shared, prefix + '-'));
}

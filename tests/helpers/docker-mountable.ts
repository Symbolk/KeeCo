import { mkdirSync, mkdtempSync } from 'node:fs';
import { resolve } from 'node:path';

/** Create isolated test storage under a directory shared with the Docker daemon. */
export function mkDockerMountableDir(prefix: string): string {
  const shared = process.env.KEECO_TEST_DOCKER_MOUNT_ROOT ?? resolve('.local/project-runtime');
  mkdirSync(shared, { recursive: true });
  return mkdtempSync(resolve(shared, prefix + '-'));
}

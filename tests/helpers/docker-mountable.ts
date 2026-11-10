import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * A unique scratch directory the local Docker daemon can bind-mount — for
 * workspace trees that the project sandbox (git/diff/run commands run inside
 * a docker container) mounts as a volume.
 *
 * This machine's Docker VM (colima profile super-entry) shares ONLY the main
 * checkout's .local/project-runtime — not macOS tmpdir and not the worktree —
 * so from a worktree run (cwd …/KeeCo/.worktree/<branch>) the tree must go
 * under the main checkout. From a plain checkout run (main checkout or CI,
 * cwd = repo root) the repo's own .local works and is gitignored. Vitest's
 * cwd is always the repo root, the same assumption `.local/test-database.yaml`
 * and `resolve('migrations')` already make.
 */
export function mkDockerMountableDir(prefix: string): string {
  const worktreeMain = resolve('../..');
  const mainCheckout = existsSync(resolve(worktreeMain, 'package.json'))
    ? worktreeMain
    : resolve('.');
  const shared =
    process.env.KEECO_TEST_DOCKER_MOUNT_ROOT ?? resolve(mainCheckout, '.local/project-runtime');
  mkdirSync(shared, { recursive: true });
  return mkdtempSync(resolve(shared, prefix + '-'));
}

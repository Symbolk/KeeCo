/**
 * Points this checkout at the committed hooks in scripts/git-hooks.
 *
 * A relative core.hooksPath resolves inside each worktree, so every checkout of
 * this repository uses its own copy of the hook — including the ones that carry
 * a different branch. The installer never fails an install: a missing hook is a
 * convenience loss, not a reason to break `npm ci`.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const HOOKS_PATH = 'scripts/git-hooks';
const HOOKS = ['pre-commit'];

function main() {
  // CI runs a fresh checkout and verifies the receipts itself; installing hooks
  // there would only slow the many installs down.
  if (process.env.CI) return;
  const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const directory = join(top, HOOKS_PATH);
  if (!existsSync(directory)) return;
  for (const hook of HOOKS) {
    const file = join(directory, hook);
    if (existsSync(file)) chmodSync(file, 0o755);
  }
  // A relative path keeps each worktree on its own copy.
  execFileSync('git', ['config', 'core.hooksPath', HOOKS_PATH], { stdio: 'ignore' });
  console.log(`git hooks installed: core.hooksPath=${HOOKS_PATH}`);
}

try {
  main();
} catch (error) {
  console.warn(`Skipped installing git hooks: ${error.message}`);
}

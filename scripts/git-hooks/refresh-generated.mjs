/**
 * Keeps the two tracked build receipts in step with the source they describe.
 *
 * `.github/workflows/verify.yml` refuses a PR whose `release-manifest.json` does
 * not match the shipped source, and `prepare` refuses a stale
 * `host-bundles.generated.ts`. Both are git-tracked files regenerated from the
 * tree, so forgetting either leaves `dev` red for every later PR — which is
 * exactly what happened before this hook existed.
 *
 * The pre-commit hook runs this with the staged path list; `--check` reports
 * without writing so the classifier can be exercised in tests.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isContextDenied } from '../check-container.mjs';

const MANIFEST = 'release-manifest.json';
const BUNDLES = 'packages/plugins/src/composition/host-bundles.generated.ts';
const PLUGIN_MODULES = 'packages/plugins/src/modules/';
const PLUGIN_COMPOSITION = 'packages/plugins/src/composition/';

/** Bundle inputs: plugin packages (esbuild bundles their relative imports) and
 * the composition layer that embeds the generated output. Everything else is
 * external to the bundle, so a change there cannot alter the receipt. */
export function affectsBundles(path) {
  return path.startsWith(PLUGIN_MODULES) || path.startsWith(PLUGIN_COMPOSITION);
}

/** The manifest covers exactly the image build context, so reuse the same
 * .dockerignore evaluation the container check uses. A denied path never
 * reaches the image and cannot change the receipt. */
export function affectsManifest(path, patterns) {
  if (path === MANIFEST) return false;
  return !isContextDenied(patterns, path);
}

export function classify(stagedPaths, patterns) {
  return {
    manifest: stagedPaths.some((path) => affectsManifest(path, patterns)),
    bundles: stagedPaths.some(affectsBundles)
  };
}

function git(args, options = {}) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, ...options });
}

function stagedPaths() {
  // --diff-filter=d skips deletions: a removed path cannot make a receipt stale.
  return git(['diff', '--cached', '--name-only', '--diff-filter=d', '-z'])
    .split('\0')
    .filter(Boolean);
}

function run(command, args) {
  execFileSync(command, args, { stdio: 'inherit' });
}

function rebuild(plan) {
  if (plan.bundles) {
    console.log('[generated] plugin sources changed; rebuilding host bundles…');
    run('npm', ['run', 'bundles:build']);
    git(['add', BUNDLES]);
  }
  // The bundle output is itself a manifest input, so refresh the manifest last.
  if (plan.manifest || plan.bundles) {
    console.log('[generated] refreshing the release source manifest…');
    run(process.execPath, ['scripts/release-manifest.mjs']);
    git(['add', MANIFEST]);
  }
}

const checkOnly = process.argv.includes('--check');
const patterns = readFileSync('.dockerignore', 'utf8')
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line.length > 0 && !line.startsWith('#'));
const plan = classify(stagedPaths(), patterns);
if (checkOnly) console.log(JSON.stringify(plan));
else rebuild(plan);

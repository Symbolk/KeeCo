import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classify } from '../git-hooks/refresh-generated.mjs';

// The real .dockerignore, reduced to the rules that decide these cases:
// the build context is a whitelist and scripts/ only ships four files.
const patterns = [
  '*',
  '!apps',
  '!packages',
  '!src',
  '!scripts',
  'scripts/*',
  '!scripts/build-plugin-bundles.mjs',
  '!scripts/check-container.mjs',
  '!scripts/release-manifest.mjs',
  '!release-manifest.json',
  '**/node_modules',
  '**/dist'
];

test('plugin module sources rebuild the bundles and the manifest', () => {
  const plan = classify(['packages/plugins/src/modules/sessions/presets.ts'], patterns);
  assert.deepEqual(plan, { manifest: true, bundles: true });
});

test('the composition layer rebuilds the bundles and the manifest', () => {
  const plan = classify(['packages/plugins/src/composition/host-bundles.generated.ts'], patterns);
  assert.deepEqual(plan, { manifest: true, bundles: true });
});

test('host UI outside the plugin tree refreshes only the manifest', () => {
  const plan = classify(['src/client/shared/repositoryProviders.ts'], patterns);
  assert.deepEqual(plan, { manifest: true, bundles: false });
});

test('a shipped script refreshes only the manifest', () => {
  const plan = classify(['scripts/release-manifest.mjs'], patterns);
  assert.deepEqual(plan, { manifest: true, bundles: false });
});

test('an unshipped script changes neither receipt', () => {
  // scripts/ is a whitelist: this file never enters the image or the bundle.
  const plan = classify(['scripts/git-hooks/refresh-generated.mjs'], patterns);
  assert.deepEqual(plan, { manifest: false, bundles: false });
});

test('documentation outside the image changes neither receipt', () => {
  const plan = classify(['docs/architecture.md', 'CONTRIBUTING.md'], patterns);
  assert.deepEqual(plan, { manifest: false, bundles: false });
});

test('the manifest never lists itself', () => {
  const plan = classify(['release-manifest.json'], patterns);
  assert.deepEqual(plan, { manifest: false, bundles: false });
});

test('a dependency tree under a shipped root still changes neither receipt', () => {
  const plan = classify(['packages/plugins/node_modules/left-pad/index.js'], patterns);
  assert.deepEqual(plan, { manifest: false, bundles: false });
});

test('one plugin file among unrelated staged files is enough to rebuild both', () => {
  const plan = classify(
    ['docs/guide.md', 'packages/plugins/src/modules/office/index.ts', 'README.md'],
    patterns
  );
  assert.deepEqual(plan, { manifest: true, bundles: true });
});

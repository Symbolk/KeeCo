import pluginClientPaths from '../../scripts/lib/plugin-client-roots.cjs';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const frontendRoot = path.dirname(fileURLToPath(import.meta.url));

// Native <select> usage that predates the shared-control boundary and still
// needs an owner-led migration. Entries match exact files: a new file fails
// the test, and an entry whose file is clean fails as stale.
const KNOWN_NATIVE_SELECTS = [
  {
    file: 'app/kee/KeeActivity.tsx',
    owner: 'zhpeng',
    reason: 'Kee activity filters and memory revision pickers still use native selects'
  },
  {
    file: 'app/kee/KeeSharedGuidance.tsx',
    owner: 'zhpeng',
    reason: 'Shared guidance attention controls still use native selects'
  },
  {
    file: 'app/kee/KeeSharedMemory.tsx',
    owner: 'zhpeng',
    reason: 'Shared memory stream picker still uses a native select'
  },
  {
    file: 'app/kee/KeeSyncSettings.tsx',
    owner: 'zhpeng',
    reason: 'Sync source picker still uses a native select'
  },
  {
    file: 'app/pages/DeviceSessionGrants.tsx',
    owner: 'zhpeng',
    reason: 'Device grant invitation scope picker still uses a native select'
  }
];

test('pins the verified Ant Design 6 dependency baseline', async () => {
  const packageJson = JSON.parse(await readFile(path.join(frontendRoot, 'package.json'), 'utf8'));

  assert.equal(packageJson.dependencies.antd, '6.6.1');
  assert.equal(packageJson.dependencies['@ant-design/icons'], '6.3.2');
  assert.equal(packageJson.dependencies['@ant-design/pro-components'], '3.1.14-6');
  assert.equal(packageJson.devDependencies['@ant-design/cli'], '6.6.1');
  assert.equal(packageJson.dependencies['@ant-design/v5-patch-for-react-19'], undefined);
});

test('does not load the Ant Design 5 React 19 compatibility patch', async () => {
  const sourceRoots = [
    path.join(frontendRoot, 'admin'),
    path.join(frontendRoot, 'app'),
    path.join(frontendRoot, 'shared'),
    path.join(frontendRoot, 'components')
  ];
  const offenders = [];

  for (const sourceRoot of sourceRoots) {
    for (const sourceFile of await listSourceFiles(sourceRoot)) {
      const source = await readFile(sourceFile, 'utf8');
      if (source.includes('@ant-design/v5-patch-for-react-19')) {
        offenders.push(path.relative(frontendRoot, sourceFile));
      }
    }
  }

  assert.deepEqual(offenders, []);
});

async function listSourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listSourceFiles(entryPath)));
      continue;
    }
    if (entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name)) {
      files.push(entryPath);
    }
  }

  return files;
}

test('uses Ant Design selects instead of native selects in product source', async () => {
  const offenders = [];
  for (const root of [
    'app',
    'admin',
    'shared',
    'components',
    ...pluginClientPaths.clientPluginRoots(frontendRoot)
  ]) {
    for (const file of await listSourceFiles(path.join(frontendRoot, root))) {
      if (file.includes('.test.')) continue;
      if (/<select(?:\s|>)/.test(await readFile(file, 'utf8'))) {
        offenders.push(path.relative(frontendRoot, file));
      }
    }
  }
  const known = new Map(KNOWN_NATIVE_SELECTS.map((entry) => [entry.file, entry]));
  const unexpected = offenders.filter((file) => !known.delete(file));
  const stale = [...known.values()].map((entry) => `${entry.file} (owner ${entry.owner})`);

  assert.deepEqual(unexpected, [], 'new native <select> usage must use the shared Select');
  assert.deepEqual(stale, [], 'stale native <select> baseline entries must be removed');
});

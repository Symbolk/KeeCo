import pluginClientPaths from '../../scripts/lib/plugin-client-roots.cjs';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const frontendRoot = path.dirname(fileURLToPath(import.meta.url));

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
  assert.deepEqual(offenders, []);
});

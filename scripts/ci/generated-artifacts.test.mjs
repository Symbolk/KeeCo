import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { refreshGenerated } from '../git-hooks/refresh-generated.mjs';

const bundle = 'packages/plugins/src/composition/host-bundles.generated.ts';
const manifest = 'release-manifest.json';
const hash = (content) => createHash('sha256').update(content).digest('hex');

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'keeco-commit-receipts-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = (file) => join(root, file);
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  const write = (file, content) => {
    mkdirSync(dirname(path(file)), { recursive: true });
    writeFileSync(path(file), content);
  };
  const stageBaseline = () => {
    git('add', '.');
    git(
      '-c',
      'core.hooksPath=.git/hooks',
      '-c',
      'user.name=KeeCo test',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '--quiet',
      '-m',
      'fixture'
    );
  };
  git('init', '--quiet');
  write('.dockerignore', '.git\nnode_modules\n');
  write('.gitignore', 'node_modules/\n');
  write(manifest, '{}\n');
  mkdirSync(path('scripts'));
  for (const file of ['release-manifest.mjs', 'check-container.mjs'])
    copyFileSync(new URL('../' + file, import.meta.url), path('scripts/' + file));
  return { root, path, git, write, stageBaseline };
}

test('generated manifests use staged source bytes and omit deletions and untracked files', (t) => {
  const f = fixture(t);
  f.write('src/entry.ts', 'original\n');
  f.write('src/deleted.ts', 'delete me\n');
  f.stageBaseline();
  f.write('src/entry.ts', 'staged\n');
  f.git('add', 'src/entry.ts');
  f.git('rm', 'src/deleted.ts');
  f.write('src/entry.ts', 'staged\nunstaged\n');
  f.write('src/untracked.ts', 'untracked\n');
  f.write(manifest, 'unrelated local edit\n');

  refreshGenerated(f.root);

  const files = new Map(
    JSON.parse(f.git('show', ':' + manifest)).sourceFiles.map(({ file, sha256 }) => [file, sha256])
  );
  assert.equal(files.get('src/entry.ts'), hash('staged\n'));
  assert.equal(files.has('src/deleted.ts'), false);
  assert.equal(files.has('src/untracked.ts'), false);
  assert.equal(readFileSync(f.path('src/entry.ts'), 'utf8'), 'staged\nunstaged\n');
  assert.equal(readFileSync(f.path(manifest), 'utf8'), 'unrelated local edit\n');
});

test('the bundle generator resolves staged workspace dependencies and stages matching receipts', (t) => {
  const f = fixture(t);
  f.write(
    'package.json',
    JSON.stringify({
      type: 'module',
      scripts: { 'bundles:build': 'node scripts/test-bundle.mjs' }
    })
  );
  f.write(
    'package-lock.json',
    JSON.stringify({
      packages: {
        '': {},
        'node_modules/@keeco/fixture': { resolved: 'packages/fixture', link: true },
        'packages/fixture': {}
      }
    })
  );
  f.write(
    'scripts/test-bundle.mjs',
    `
    import { writeFileSync, readFileSync } from 'node:fs';
    import text from '@keeco/fixture';
    writeFileSync(${JSON.stringify(bundle)}, text +
      readFileSync('packages/plugins/src/file.txt', 'utf8'));
  `
  );
  f.write(
    'packages/fixture/package.json',
    JSON.stringify({
      name: '@keeco/fixture',
      type: 'module',
      exports: './index.mjs'
    })
  );
  f.write('packages/fixture/index.mjs', 'export default "staged workspace\\n";\n');
  f.write(bundle, 'old bundle\n');
  f.write('packages/plugins/src/file.txt', 'original\n');
  f.stageBaseline();
  f.write('packages/plugins/src/file.txt', 'staged plugin\n');
  f.git('add', 'packages/plugins/src/file.txt');
  f.write('packages/plugins/src/file.txt', 'unstaged plugin\n');
  f.write('packages/fixture/index.mjs', 'export default "unstaged workspace\\n";\n');
  mkdirSync(f.path('node_modules/@keeco'), { recursive: true });
  symlinkSync(
    f.path('packages/fixture'),
    f.path('node_modules/@keeco/fixture'),
    process.platform === 'win32' ? 'junction' : 'dir'
  );

  refreshGenerated(f.root);

  const expected = 'staged workspace\nstaged plugin\n';
  assert.equal(f.git('show', ':' + bundle), expected);
  assert.equal(readFileSync(f.path(bundle), 'utf8'), expected);
  const files = JSON.parse(f.git('show', ':' + manifest)).sourceFiles;
  assert.equal(files.find(({ file }) => file === bundle)?.sha256, hash(expected));
});

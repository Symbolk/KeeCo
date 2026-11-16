import { createRequire } from 'node:module';
import { mkdtemp, mkdir, realpath, rm, symlink, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { newEntityId } from '@keeco/ids';
import { readHostBundle } from '@keeco/plugins/composition';
import { SqliteDatabase } from '@keeco/storage';
import { expect, it } from 'vitest';
import { AppWeaveHost } from '../apps/api/src/appweave-host.js';
import { PluginBrowserHost } from '../apps/api/src/plugin-browser-host.js';

it('materializes and reuses AppWeave dependencies without elevated link privileges', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-appweave-materialization-')));
  if (
    dirname(root) !== (await realpath(tmpdir())) ||
    !basename(root).startsWith('keeco-appweave-materialization-')
  )
    throw new Error('Unexpected test cleanup path');
  const database = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
  const directory = join(root, 'appweave');
  const unavailable = () => {
    throw new Error('Materialization must not access application or browser services');
  };
  const options = {
    directory,
    evidenceDirectory: join(root, 'evidence'),
    database,
    archivedPackage: async () => null,
    ownerId: newEntityId(),
    service: unavailable,
    browser: new PluginBrowserHost(database, unavailable, unavailable)
  };
  const bundle = await readHostBundle('appweave');
  const link = join(directory, 'packages', bundle.supply.digest.slice(7), 'node_modules');
  try {
    const host = new AppWeaveHost(options);
    const initialized = await host.initialize(bundle);
    const require = createRequire(import.meta.url);
    const dependencies = dirname(dirname(require.resolve('tsx/package.json')));
    expect(await realpath(link)).toBe(await realpath(dependencies));
    const bundledRequire = createRequire(join(initialized.directory, 'package.json'));
    expect(bundledRequire.resolve('tsx/package.json')).toBe(require.resolve('tsx/package.json'));
    await host.validateProgram('bundle.appweave');

    const restarted = new AppWeaveHost(options);
    expect((await restarted.initialize(bundle)).directory).toBe(initialized.directory);
    await restarted.validateProgram('bundle.appweave');

    // Existing links must still be checked against the trusted dependency root.
    await unlink(link);
    const other = join(root, 'other-dependencies');
    await mkdir(other);
    await symlink(other, link, process.platform === 'win32' ? 'junction' : 'dir');
    await expect(new AppWeaveHost(options).initialize(bundle)).rejects.toThrow(
      'appweave_dependencies_changed'
    );
  } finally {
    await database.close();
    // Remove the link itself before recursively cleaning this isolated fixture.
    await unlink(link).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    await rm(root, { recursive: true, force: true });
  }
});

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { toBundlePackageSupply } from '@keeco/imports';
import type { StandardResourceContext } from '@keeco/plugin-platform';
import { AppWeaveHost } from '../packages/plugins/src/modules/appweave-mcp/host/generated-plugins.js';
import type { PluginBrowserHost } from '../apps/api/src/plugin-browser-host.js';
import { archivedSkillFiles } from './helpers/archived-appweave-skill.js';

it('restores the trusted generated wrapper and detects a changed cached skill', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-appweave-materialization-'));
  try {
    const source = await archivedSkillFiles(join(root, 'source'), 'https://example.test');
    const digest = toBundlePackageSupply(source).digest;
    const context = {
      revisionDigest: digest,
      installationId: newEntityId()
    } as StandardResourceContext;
    const load = () =>
      new AppWeaveHost({
        directory: root,
        evidenceDirectory: join(root, 'evidence'),
        browser: {} as PluginBrowserHost
      });
    const files = source.map(({ path, content }) => ({ path, bytes: content }));
    for (const host of [load(), load()]) {
      expect(await host.services(context, 'sample', files)).toMatchObject([
        { name: 'appweave-isolated-operations' }
      ]);
    }
    await writeFile(
      join(root, 'packages', digest.slice(7), 'skills/sample-site/src/index.ts'),
      'changed'
    );
    await expect(load().services(context, 'sample', files)).rejects.toThrow(
      'appweave_package_materialization_changed'
    );
    const changed = files.map((file) =>
      file.path === 'index.mjs' ? { ...file, bytes: new TextEncoder().encode('changed') } : file
    );
    await expect(load().services(context, 'sample', changed)).rejects.toThrow(
      'appweave_runtime_not_trusted'
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

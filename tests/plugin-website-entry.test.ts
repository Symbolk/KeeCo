import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { expect, it } from 'vitest';
import { PluginBrowserHost } from '../apps/api/src/plugin-browser-host.js';

it('selects the configured login path within an installation binding and preserves the binding on conflicts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'plugin-website-entry-'));
  const database = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
  const installationId = newEntityId();
  const actor = { tenantId: newEntityId(), subjectId: newEntityId(), subjectKind: 'user' as const };
  const url = 'https://business.example/tenant/login';
  const config = configSchema.parse({
    browserUse: { launchRoot: root, pluginStartUrls: { [installationId]: url } }
  });
  const unavailable = () => {
    throw Error('Reading an entry must not launch a browser');
  };
  const host = new PluginBrowserHost(
    database,
    unavailable,
    unavailable,
    config.browserUse?.pluginStartUrls
  );
  try {
    await host.initialize();
    expect(await host.startUrl(actor, installationId, 'v1')).toBe(url);
    await host.bindOrigin(actor, installationId, 'v1', 'https://business.example');
    expect(await host.startUrl(actor, installationId, 'v1')).toBe(url);
    await host.bindOrigin(actor, installationId, 'v2', 'https://restricted.example');
    expect(await host.startUrl(actor, installationId, 'v2')).toBe('https://restricted.example');
    expect(await host.startUrl(actor, newEntityId(), 'v2')).toBeUndefined();
  } finally {
    await database.close();
    await rm(root, { recursive: true, force: true });
  }
});

import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { it, expect } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';

it('recovers settings only from the registered knowledge adapter and withdraws every legacy executable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-config-'));
  const file = join(root, 'deployment.yaml');
  const standard = { id: 'standard', entry: '/operator/standard', args: [] };
  const knowledge = {
    id: 'knowledge-subscription',
    entry: '/removed/node',
    args: ['/removed/knowledge/engine/server.mjs'],
    hostAdapter: {
      entry: '/removed/knowledge/engine/host-adapter.mjs',
      sha256: '4b4225d216e74def979b2c412abb7190e26a9de698a7a7219242bb9e93287631',
      resources: 'host',
      capabilities: [
        'model.chat',
        'network.request',
        'artifacts.write',
        'progress.report',
        'artifacts.deliver'
      ],
      configuration: { python: '/operator/python', crawlerRoot: '/operator/crawler' },
      networkHosts: ['operator.example']
    }
  };
  const load = async (programs: unknown[], settings?: unknown) => {
    await writeFile(
      file,
      stringify({
        mcp: { servedPackages: ['ordinary-mcp'], executables: programs },
        ...(settings ? { knowledgeSubscription: settings } : {})
      })
    );
    return loadConfig(file);
  };
  try {
    const unknown = { ...knowledge, id: 'other' };
    const unrecognized = {
      ...knowledge,
      hostAdapter: { ...knowledge.hostAdapter, sha256: 'f'.repeat(64) }
    };
    const restricted = {
      ...knowledge,
      hostAdapter: { ...knowledge.hostAdapter, capabilities: [] }
    };
    const migrated = await load([unknown, knowledge, standard]);
    expect(migrated.mcp).toEqual({ servedPackages: ['ordinary-mcp'], executables: [standard] });
    expect(migrated.knowledgeSubscription).toEqual({
      configuration: knowledge.hostAdapter.configuration,
      networkHosts: ['operator.example']
    });
    expect((await load([unknown, unrecognized, restricted])).knowledgeSubscription).toBeUndefined();
    expect((await load([unknown, unrecognized, restricted])).mcp?.executables).toEqual([]);
    const explicit = { configuration: { crawlerRoot: '/new/path' }, networkHosts: [] };
    expect((await load([knowledge], explicit)).knowledgeSubscription).toEqual(explicit);
    expect(configSchema.safeParse({ mcp: { executables: [knowledge] } }).success).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { appStoreManifestSchema, type AppStoreManifest } from '@keeco/contracts';
import { resolveInstallationGraph } from '../packages/plugin-platform/dist/resources/installation-graph.js';

const reference = () => ({ itemId: newEntityId(), versionId: newEntityId() });
const legacy = {
  schemaVersion: 1 as const,
  hosts: ['desktop' as const],
  capabilities: [],
  permissions: []
};
function declaration() {
  return {
    ...legacy,
    schemaVersion: 2,
    application: { position: 'standalone', display: 'application', domains: ['research'] },
    composition: {
      type: 'app-composition-v1',
      provides: [
        { key: 'research', kind: 'agent', locator: { kind: 'artifact-path', path: 'agent.json' } },
        {
          key: 'methods',
          kind: 'skill',
          locator: { kind: 'artifact-path', path: 'skills/SKILL.md' }
        }
      ],
      contains: [{ key: 'runtime', ...reference() }],
      requires: [reference()],
      uses: [{ key: 'optional-search', kind: 'source', capabilityKey: 'web.search' }],
      entrypoints: [{ key: 'start', componentKey: 'research', action: 'use-in-session' }]
    }
  };
}

it('accepts a versioned mixed composition while keeping old bytes unchanged', () => {
  const input = declaration();
  expect(appStoreManifestSchema.safeParse(input).success).toBe(true);
  expect(JSON.stringify(appStoreManifestSchema.parse(legacy))).toBe(JSON.stringify(legacy));
});

it('traverses contains and requires in the original graph without installing uses', async () => {
  const root = reference(),
    manifest = declaration();
  const ids = [root, manifest.composition.contains[0]!, manifest.composition.requires[0]!];
  const loaded: string[] = [];
  const graph = await resolveInstallationGraph(
    { ...root, host: 'desktop', versionPolicy: 'fixed', configuration: [] },
    async (itemId, versionId) => {
      loaded.push(itemId);
      return {
        itemId,
        versionId,
        artifactDigest: `sha256:${'a'.repeat(64)}`,
        settings: {},
        manifest: (itemId === root.itemId ? manifest : legacy) as unknown as AppStoreManifest
      };
    }
  );
  expect(graph.map((n) => n.itemId)).toEqual(ids.map((n) => n.itemId));
  expect(loaded).toEqual(ids.map((n) => n.itemId));
  expect(graph[0]?.manifest).toEqual(manifest);
});

it.each([
  'legacy-dependencies',
  'unknown-format',
  'empty',
  'duplicate-component',
  'dangling-entry',
  'duplicate-entry',
  'absolute-path',
  'parent-path',
  'backslash-path',
  'unknown-type',
  'excess-relations'
])('refuses invalid composition: %s', (kind) => {
  const manifest = declaration();
  if (kind === 'legacy-dependencies') Object.assign(manifest, { dependencies: [reference()] });
  if (kind === 'unknown-format') manifest.composition.type = 'unknown';
  if (kind === 'empty') {
    manifest.composition.provides = [];
    manifest.composition.contains = [];
  }
  if (kind === 'duplicate-component') manifest.composition.contains[0]!.key = 'research';
  if (kind === 'dangling-entry') manifest.composition.entrypoints[0]!.componentKey = 'missing';
  if (kind === 'duplicate-entry')
    manifest.composition.entrypoints.push({ ...manifest.composition.entrypoints[0]! });
  if (kind === 'absolute-path') manifest.composition.provides[0]!.locator.path = '/private/key';
  if (kind === 'parent-path') manifest.composition.provides[0]!.locator.path = 'nested/../outside';
  if (kind === 'backslash-path') manifest.composition.provides[0]!.locator.path = 'nested\\outside';
  if (kind === 'unknown-type') manifest.composition.provides[0]!.kind = 'unknown';
  if (kind === 'excess-relations')
    manifest.composition.requires = Array.from({ length: 64 }, reference);
  expect(appStoreManifestSchema.safeParse(manifest).success).toBe(false);
});

it.each(['cycle', 'version-conflict', 'capacity'] as const)(
  'keeps the original %s graph bound across composition edges',
  async (mode) => {
    const root = reference(),
      child = reference();
    const chain = Array.from({ length: 129 }, reference);
    const start = mode === 'capacity' ? chain[0]! : root;
    let reads = 0;
    await expect(
      resolveInstallationGraph(
        { ...start, host: 'desktop', versionPolicy: 'fixed', configuration: [] },
        async (itemId, versionId) => {
          reads++;
          const manifest = declaration();
          manifest.composition.contains = [];
          manifest.composition.requires = [];
          if (mode === 'cycle') manifest.composition.requires = [root];
          if (mode === 'version-conflict' && itemId === root.itemId) {
            manifest.composition.contains = [{ key: 'child', ...child }];
            manifest.composition.requires = [{ ...child, versionId: newEntityId() }];
          }
          if (mode === 'capacity') {
            const index = chain.findIndex((node) => node.itemId === itemId);
            if (chain[index + 1]) manifest.composition.requires = [chain[index + 1]!];
          }
          return {
            itemId,
            versionId,
            artifactDigest: `sha256:${'a'.repeat(64)}`,
            settings: {},
            manifest: appStoreManifestSchema.parse(manifest)
          };
        }
      )
    ).rejects.toMatchObject({ code: 'app_store_dependency_invalid' });
    expect(reads).toBeLessThanOrEqual(128);
  }
);

it('deduplicates the same required version without rewriting its contains/requires semantics', async () => {
  const root = reference(),
    child = reference(),
    manifest = declaration();
  manifest.composition.contains = [{ key: 'shared', ...child }];
  manifest.composition.requires = [child];
  const graph = await resolveInstallationGraph(
    { ...root, host: 'desktop', versionPolicy: 'fixed', configuration: [] },
    async (itemId, versionId) => ({
      itemId,
      versionId,
      artifactDigest: `sha256:${'a'.repeat(64)}`,
      settings: {},
      manifest: appStoreManifestSchema.parse(itemId === root.itemId ? manifest : legacy)
    })
  );
  expect(graph.map((node) => node.itemId)).toEqual([root.itemId, child.itemId]);
  expect(graph[0]!.manifest).toEqual(manifest);
});

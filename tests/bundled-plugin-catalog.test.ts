import { describe, expect, it } from 'vitest';
import { parseDisplay } from '@linkeedeck/plugin-contracts';
import { apiProfile, platformProfile } from '../packages/plugins/src/composition/profiles/index.js';
import { cordisHost, lockProfile, resolveProfile } from '@keeco/plugins';
import { bundledPluginCatalog } from '../apps/api/src/bundled-plugin-catalog.js';

describe('bundled Cordis plugin market projection', () => {
  it('lists each process capability once without claiming tenant installation rights', () => {
    const rows = [...platformProfile, ...apiProfile].map((entry) => ({
      id: entry.id,
      name: entry.name,
      active: ['keeco-monitor', 'keeco-office', 'keeco-agent-runs'].includes(entry.id)
    }));
    const documents = bundledPluginCatalog(rows);
    expect(new Set(documents.map((item) => item.product.packageKey)).size).toBe(documents.length);
    expect(documents).toHaveLength(rows.length);
    expect(documents.every((item) => item.product.sourceNamespace === 'bundled')).toBe(true);
    expect(documents.every((item) => item.release === null)).toBe(true);
    expect(documents.every((item) => item.actions.length === 0)).toBe(true);
    expect(documents.find((item) => item.product.packageKey === 'office')?.context.health).toBe(
      'available'
    );
    expect(documents.find((item) => item.product.packageKey === 'document')?.context.health).toBe(
      'unavailable'
    );
  });

  it('shows exact retained code only for an active API entry in a verified release', () => {
    const entries = [
      { id: 'keeco-monitor', name: '@keeco/monitor' },
      { id: 'keeco-office', name: '@keeco/plugins/builtin/office', disabled: true }
    ];
    const resolved = resolveProfile(
      [{ id: 'test-bundle', version: '1.0.0', entries, peers: cordisHost }],
      cordisHost
    );
    const profile = lockProfile(
      {
        ...resolved,
        deployment: { apiEntryIds: ['keeco-monitor'], workerEntryIds: ['keeco-monitor'] }
      },
      [
        {
          name: '@keeco/monitor',
          version: '1.0.0',
          digest: `sha256:${'a'.repeat(64)}`,
          tenantId: 'tenant-1',
          artifactId: 'retained-monitor'
        }
      ]
    );
    const documents = bundledPluginCatalog(
      entries.map((entry) => ({ ...entry, active: !entry.disabled })),
      new Set(),
      { profile, createdAt: '2026-09-27T00:00:00.000Z', ready: true }
    );
    expect(documents.find((item) => item.product.packageKey === 'monitor')?.release).toEqual({
      sourceNamespace: 'bundled',
      releaseId: profile.publicationId,
      releaseDigest: `sha256:${'a'.repeat(64)}`,
      version: '1.0.0',
      protocol: 'builtin',
      delivery: 'builtin-static',
      compatibility: {},
      permissionSummary: [],
      publishedAt: '2026-09-27T00:00:00.000Z',
      catalogOnly: true
    });
    expect(documents.find((item) => item.product.packageKey === 'office')?.release).toBeNull();
    for (const document of documents) expect(parseDisplay(document)).toEqual(document);
    expect(
      bundledPluginCatalog(
        [{ id: 'keeco-monitor', name: '@keeco/monitor', active: true }],
        new Set(),
        { profile, createdAt: '2026-09-27T00:00:00.000Z', ready: false }
      )[0]?.context.health
    ).toBe('unavailable');
  });
});

it('projects actual packaged authoring READMEs with meaningful names and safe reference inventory', async () => {
  const { readFile } = await import('node:fs/promises');
  const { bundledPluginDocumentation } =
    await import('../apps/api/src/bundled-plugin-documentation.js');
  for (const key of ['agent-creator', 'skill-creator', 'agent-optimizer', 'skill-optimizer']) {
    const document = bundledPluginCatalog([
      { id: `keeco-${key}`, name: `@keeco/${key}`, active: true }
    ])[0]!;
    const readme = await readFile(
      new URL(`../packages/plugins/src/builtin/authoring/${key}/README.md`, import.meta.url),
      'utf8'
    );
    expect(document.product.documentation).toBe(readme);
    expect(document.product.name).not.toBe(`@keeco/${key}`);
    expect(parseDisplay(document)).toEqual(document);
    const files = bundledPluginDocumentation(key);
    expect(files.map((file) => file.path)).toEqual([
      'README.md',
      `skills/${key}/SKILL.md`,
      `skills/${key}/references/workflow.md`,
      `skills/${key}/references/limits.md`,
      'plugin.json',
      'configuration.md'
    ]);
    const { parseAgentPluginPackage } = await import('@keeco/imports');
    const parsed = parseAgentPluginPackage({
      market: 'agent-plugins',
      files: files.map((f) => ({ path: f.path, content: new TextEncoder().encode(f.content) }))
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.pkg.skills.map((s) => s.name)).toEqual([key]);
      expect(parsed.pkg.schemaConformant).toBe(true);
    }
    expect(
      files.every((file) => file.content.length > 100 && /^sha256:[a-f0-9]{64}$/.test(file.digest))
    ).toBe(true);
  }
  expect(bundledPluginDocumentation('../../config/local.yaml')).toEqual([]);
  expect(bundledPluginDocumentation('__proto__')).toEqual([]);
});

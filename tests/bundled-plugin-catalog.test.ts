import { describe, expect, it } from 'vitest';
import {
  assetI18nSchema,
  legacyPluginDisplaySchema,
  localizedAsset,
  localizedAssetField
} from '@keeco/contracts';
import {
  apiProfile,
  platformProfile,
  personalLocalProfile
} from '../packages/plugins/src/composition/profiles/index.js';
import { cordisHost, lockProfile, resolveProfile } from '@keeco/plugins';
import { bundledPluginCatalog } from '../apps/api/src/bundled-plugin-catalog.js';

function validateBundledDisplay(document: ReturnType<typeof bundledPluginCatalog>[number]) {
  expect(document.schemaVersion).toBe('keeco.plugin.display/v4');
  const { i18n, ...product } = document.product;
  expect(assetI18nSchema.parse(i18n)).toEqual(i18n);
  expect(typeof product.name).toBe('string');
  expect(typeof product.summary).toBe('string');
  // KeeCo's display extension is validated above; the underlying protocol fields retain their contract.
  const core = {
    schemaVersion: 'tlaic.plugin.display/v1',
    product,
    release: document.release,
    context: document.context,
    actions: document.actions
  };
  expect(legacyPluginDisplaySchema.parse(core)).toEqual(core);
}
describe('bundled Cordis plugin market projection', () => {
  it('rejects executable install actions and private fields in a historical catalog-only display', () => {
    const [document] = bundledPluginCatalog([{ id: 'tools', name: 'tools', active: true }]);
    const { i18n: _translations, ...product } = document!.product;
    const historical = {
      schemaVersion: 'tlaic.plugin.display/v1',
      product,
      release: null,
      context: document!.context,
      actions: []
    };
    expect(legacyPluginDisplaySchema.parse(historical)).toEqual(historical);
    expect(
      legacyPluginDisplaySchema.safeParse({
        ...historical,
        actions: [{ code: 'install', executable: true, blockers: [] }]
      }).success
    ).toBe(false);
    expect(
      legacyPluginDisplaySchema.safeParse({ ...historical, sessionExecution: {} }).success
    ).toBe(false);
  });
  it('covers every shipped catalog entry with bilingual metadata without changing runtime facts', () => {
    const entries = [
      ...new Map(
        [
          ...platformProfile,
          ...apiProfile,
          ...personalLocalProfile,
          { id: 'personal-local-runs', name: '@keeco/personal-local-runs' }
        ].map((entry) => [entry.id, entry])
      ).values()
    ];
    const rows = entries.map((entry, index) => ({ ...entry, active: index % 2 === 0 }));
    const documents = bundledPluginCatalog(rows);
    for (const [index, document] of documents.entries()) {
      const { product, context } = document;
      for (const language of ['zh-CN', 'en']) {
        const display = localizedAsset(product, language);
        expect(display.name, product.packageKey).not.toMatch(
          /^@keeco\/|^未命名插件$|^Unnamed plugin$/
        );
        expect(display.name, product.packageKey).not.toBe(product.packageKey);
        expect(display.summary, product.packageKey).not.toBe('KeeCo 内置 Cordis 能力。');
        expect(display.summary.trim(), product.packageKey).not.toBe('');
        expect(product.i18n?.translations[language]?.name, product.packageKey).toBeTruthy();
        expect(product.sceneTags.length, product.packageKey).toBeGreaterThan(0);
        for (const [tagIndex] of product.sceneTags.entries()) {
          const field = `sceneTags.${tagIndex}`;
          expect(product.i18n?.translations[language]?.[field], product.packageKey).toBeTruthy();
          if (language === 'en')
            expect(localizedAssetField(product, field, language)).not.toMatch(/[\u4e00-\u9fff]/);
        }
      }
      expect(context.health).toBe(rows[index]!.active ? 'available' : 'unavailable');
      expect(document.actions).toEqual([]);
      expect(document.release).toBeNull();
    }
  });

  it('keeps an unknown entry identifiable without inventing a product description or abilities', () => {
    const document = bundledPluginCatalog([
      { id: 'keeco-unlisted', name: '@keeco/internal/unlisted', active: true }
    ])[0]!;
    expect(document.product.packageKey).toBe('unlisted');
    expect(localizedAsset(document.product, 'zh-CN').name).toBe('未命名插件');
    expect(localizedAsset(document.product, 'en').name).toBe('Unnamed plugin');
    expect(document.product.summary).toBe('');
    expect(document.product.sceneTags).toEqual([]);
    expect(document.context.health).toBe('available');
  });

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
      { id: 'keeco-office', name: '@keeco/plugins/documents', disabled: true }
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
    for (const document of documents) validateBundledDisplay(document);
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
      new URL(`../packages/plugins/src/modules/authoring/${key}/README.md`, import.meta.url),
      'utf8'
    );
    expect(document.product.documentation).toBe(readme);
    expect(document.product.name).not.toBe(`@keeco/plugins/${key}`);
    validateBundledDisplay(document);
    const files = bundledPluginDocumentation(key);
    expect(files.map((file) => file.path)).toEqual([
      'README.md',
      'en/README.md',
      `skills/${key}/SKILL.md`,
      `skills/${key}/references/workflow.md`,
      `skills/${key}/references/limits.md`,
      'keeco.yaml',
      'plugin.json',
      'configuration.md',
      'en/configuration.md'
    ]);
    const { importManifestPackage, parseAgentPluginPackage } = await import('@keeco/imports');
    const assets = files.map((f) => ({
      path: f.path,
      content: new TextEncoder().encode(f.content)
    }));
    const icon = await readFile(
      new URL(`../packages/plugins/src/modules/authoring/${key}/icon.svg`, import.meta.url)
    );
    assets.push({ path: 'icon.svg', content: new Uint8Array(icon) });
    expect(document.product.icon).toBe('data:image/svg+xml;base64,' + icon.toString('base64'));
    const { supply } = importManifestPackage(assets);
    expect(supply.packageKey).toBe(key);
    expect(supply.components.map((c) => c.id)).toEqual(['skill:' + key]);
    const parsed = parseAgentPluginPackage({ market: 'agent-plugins', files: assets });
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

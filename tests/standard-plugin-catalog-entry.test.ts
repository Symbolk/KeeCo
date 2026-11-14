import { expect, it } from 'vitest';
import { readHostBundle } from '../apps/api/src/builtin-bundles.js';
import { standardPluginCatalogEntry } from '../apps/api/src/standard-plugin-catalog-entry.js';

it('attributes usage and documentation to the shipped release, not an imported namesake', async () => {
  const bundle = await readHostBundle('feishu');
  const entry = standardPluginCatalogEntry(bundle.supply, [bundle]);
  expect(entry).toMatchObject({
    hostKey: 'feishu',
    publisher: 'KeeCo',
    name: { 'zh-CN': '飞书' },
    features: [{ key: 'feishu' }]
  });
  expect(entry.documentationFiles?.some((file) => file.path === 'README.md')).toBe(true);
  const imported = standardPluginCatalogEntry(
    {
      ...bundle.supply,
      digest: 'sha256:' + 'a'.repeat(64),
      originalManifest: {
        name: bundle.supply.packageKey,
        description: '独立发布的插件',
        author: { name: 'Example' },
        privateSetting: 'never expose'
      }
    },
    [bundle]
  );
  expect(imported.publisher).toBe('Example');
  expect(imported.hostKey).toBeUndefined();
  expect(imported.documentationFiles).toBeUndefined();
  expect(imported.features).toHaveLength(0);
  expect(JSON.stringify(imported)).not.toContain('never expose');
});

it('projects the tools, Skills and library of the shipped KeeCo-Office revision', async () => {
  const { OFFICE_TOOLS, officeSkillDefinitions, officeManagement } =
    await import('@keeco/plugins/builtin/office');
  const bundle = await readHostBundle('documents');
  const entry = standardPluginCatalogEntry(bundle.supply, [bundle]);
  expect(entry.name).toBe('KeeCo-Office');
  expect(entry.contents?.tools).toEqual(OFFICE_TOOLS.map((tool) => tool.name));
  expect(entry.contents?.skills.map((skill) => skill.key)).toEqual(
    officeSkillDefinitions.map((skill) => skill.key)
  );
  expect(
    entry.contents?.skills.every((skill) => skill.name['zh-CN'] && skill.summary['zh-CN'])
  ).toBe(true);
  expect(entry.contents?.templateLibrary).toBe(officeManagement.href);
  expect(
    standardPluginCatalogEntry({ ...bundle.supply, digest: 'sha256:' + 'b'.repeat(64) }, [bundle])
      .contents
  ).toBeUndefined();
});

it('shows the Skills shipped in a matching host bundle', async () => {
  const bundle = await readHostBundle('klein');
  const entry = standardPluginCatalogEntry(bundle.supply, [bundle]);
  expect(entry.contents?.skills).toContainEqual(
    expect.objectContaining({
      key: 'klein-compile',
      summary: expect.objectContaining({ 'zh-CN': expect.stringContaining('Plane') })
    })
  );
  expect(
    standardPluginCatalogEntry({ ...bundle.supply, digest: 'other' }, [bundle]).contents
  ).toBeUndefined();
});

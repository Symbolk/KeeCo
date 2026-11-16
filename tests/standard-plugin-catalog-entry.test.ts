import { expect, it } from 'vitest';
import { parseAgentSkill } from '@keeco/imports';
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
  expect(entry.contents?.skills).toContainEqual(
    expect.objectContaining({ key: 'builtin.office.report-pptx', slug: 'report-pptx' })
  );
  expect(entry.contents?.templateLibrary).toBe(officeManagement.href);
  expect(
    standardPluginCatalogEntry({ ...bundle.supply, digest: 'sha256:' + 'b'.repeat(64) }, [bundle])
      .contents
  ).toBeUndefined();
});

it('shows the Skills shipped in a matching host bundle', async () => {
  const bundle = await readHostBundle('klein');
  const entry = standardPluginCatalogEntry(bundle.supply, [bundle]);
  const file = bundle.supply.files.find((f) => f.path === 'skills/klein-compile/SKILL.md')!;
  const skill = parseAgentSkill(file.content, 'klein-compile');
  expect(entry.contents?.skills).toContainEqual(
    expect.objectContaining({
      key: 'klein-compile',
      summary: expect.objectContaining({ 'zh-CN': skill.metadata['description'] }),
      instruction: skill.body
    })
  );
  expect(
    standardPluginCatalogEntry({ ...bundle.supply, digest: 'other' }, [bundle]).contents
  ).toBeUndefined();
});

it('publishes the individual instructions of the four shipped meeting skills', async () => {
  const { meetingSkillDefinitions } = await import('@keeco/plugins/builtin/meeting');
  const bundle = await readHostBundle('meeting');
  const entry = standardPluginCatalogEntry(bundle.supply, [bundle]);
  expect(entry.contents?.skills.map((s) => [s.key, s.instruction])).toEqual(
    meetingSkillDefinitions.map((s) => [s.key, s.instruction])
  );
  expect(entry.contents?.skills).toHaveLength(4);
  expect(entry.contents?.skills).toContainEqual(
    expect.objectContaining({ key: 'builtin.meeting.meeting-review', slug: 'meeting-review' })
  );
});

async function compiledEntry(web: boolean, catalog?: unknown) {
  const { bundleLayout } = await import(
    new URL('../packages/plugins/bundles/klein/compiler/bundle-layout.mjs', import.meta.url).href
  );
  const manifest = bundleLayout(
    { key: 'example', name: 'Example', version: '0.1.0' },
    web,
    catalog
  )['package.json'];
  return standardPluginCatalogEntry(
    { packageKey: 'example', digest: 'compiled', originalManifest: manifest, components: [] },
    []
  );
}

it('publishes searchable fields only for pages with a supported search action', async () => {
  const fields = [
    { page_id: 'users', kind: 'input', semantic_name: '登录名称' },
    { page_id: 'editor', kind: 'input', semantic_name: '新密码' },
    { page_id: 'editor', kind: 'button', semantic_name: '修改' }
  ];
  const withoutSearch = await compiledEntry(true, { elements: fields });
  expect(withoutSearch.features.map((f) => f.key)).toEqual(['web_inspect', 'web_menu']);
  const entry = await compiledEntry(true, {
    elements: [...fields, { page_id: 'users', kind: 'button', semantic_name: '搜索' }]
  });
  const search = entry.features.find((f) => f.key === 'web_search');
  expect(search?.name['zh-CN']).toBe('按条件查询表格');
  expect(search?.summary['zh-CN']).toContain('登录名称');
  expect(JSON.stringify(entry.features)).not.toMatch(/新密码|修改/);
});

it('lists compiled GET endpoints and accepts packages predating feature declarations', async () => {
  const entry = await compiledEntry(false, {
    tools: [{ name: 'users', request: { path: '/users' } }]
  });
  expect(entry.features).toMatchObject([
    { key: 'users', name: { 'zh-CN': '读取 /users', en: 'Read /users' } }
  ]);
  expect((await compiledEntry(false)).features).toEqual([]);
});

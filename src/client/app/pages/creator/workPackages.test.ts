// The importer's byte checks meet arrays of another realm under the browser-like test environment.
// @vitest-environment node
import { parseManifest } from '@keeco/imports/manifest';
import { assembleManifestPackage, manifestPackageSupply } from '@keeco/imports/local-preview';
import { createInitialAgentSpec } from '@keeco/plugins/authoring/client/agentWorkflow/model/agentDraftFactory';
import { expect, it } from 'vitest';
import {
  agentPackageFiles,
  pluginManifestFile,
  pluginResourceName,
  pluginStarterFiles,
  skillEntryName,
  skillPackageFiles,
  type PackageFiles
} from './workPackages';

const toFiles = (files: PackageFiles) =>
  Object.entries(files).map(([path, content]) => ({
    path,
    content: new TextEncoder().encode(content)
  }));

it('names a skill entry from its title, whatever the title is written in', () => {
  expect(skillEntryName('code-review')).toBe('code-review');
  expect(skillEntryName('周报写作')).toBe('周报写作');
  expect(skillEntryName('PDF 处理（第二版）')).toBe('pdf-处理-第二版');
  expect(skillEntryName('  周报 写作！ ')).toBe('周报-写作');
  expect(skillEntryName('!!!')).toBe('skill');
});

it('writes a skill as a keeco.yaml package that KeeCo assembles and checks', () => {
  const files = skillPackageFiles({
    key: 'authored.5f2f9f5c9a2b4d6e',
    title: '周报写作',
    description: '按项目整理本周进展',
    instruction: '按项目分组列出本周完成、进行中和下周计划。',
    revision: 3
  });
  expect(Object.keys(files).sort()).toEqual(['SKILL.md', 'keeco.yaml']);
  const manifest = parseManifest(files['keeco.yaml']!);
  expect([...manifest.resources.values()]).toEqual([
    expect.objectContaining({
      kind: 'Skill',
      metadata: expect.objectContaining({
        name: 'authored.5f2f9f5c9a2b4d6e',
        title: '周报写作',
        version: '3.0.0'
      }),
      spec: expect.objectContaining({ path: 'SKILL.md', sourceName: '周报写作' })
    })
  ]);
  expect(files['SKILL.md']).toBe(
    '---\nname: 周报写作\ndescription: 按项目整理本周进展\nversion: 3.0.0\n---\n按项目分组列出本周完成、进行中和下周计划。\n'
  );
  // The importer's own two steps, as the app's local preview runs them: assemble, then compile.
  // A standalone skill compiles to the same install target as an imported skill directory.
  const assembly = assembleManifestPackage(toFiles(files));
  const supply = manifestPackageSupply(toFiles(files), assembly);
  expect(supply.format).toBe('agent-plugins');
  expect(supply.components.map((component) => [component.kind, component.name])).toEqual([
    ['agent-skill', '周报写作']
  ]);
  expect(assembly.root).toBeTruthy();
});

it('keeps a skill without a key, or with a long description, inside the package rules', () => {
  const files = skillPackageFiles({
    title: 'PDF 处理（第二版）',
    description: `很长。`.repeat(900),
    instruction: '读取 PDF。',
    revision: 1
  });
  const entry = files['SKILL.md']!;
  expect(entry.split('\n')[1]).toBe('name: pdf-处理-第二版');
  // A frontmatter description stops at 1024 characters.
  expect(entry.split('\n')[2]).toBe(`description: ${'很长。'.repeat(341)}很`);
  const supply = manifestPackageSupply(toFiles(files), assembleManifestPackage(toFiles(files)));
  expect(supply.packageKey).toBeTruthy();
});

it('writes an agent as a keeco.yaml package whose definition passes the manifest parser', () => {
  const definition = createInitialAgentSpec({
    key: 'weekly-report',
    name: '周报助手',
    goal: '整理本周进展',
    sandbox: false
  });
  const files = agentPackageFiles({
    id: '01900000-0000-7000-8000-000000000951',
    title: '周报助手',
    description: '整理本周进展',
    definition,
    version: 2
  });
  expect(Object.keys(files).sort()).toEqual(['agent.json', 'keeco.yaml']);
  expect(JSON.parse(files['agent.json']!)).toEqual(definition);
  expect(files['keeco.yaml']).toContain('path: agent.json');
  // The real importer reads the definition through the same parser the platform uses.
  const assembly = assembleManifestPackage(toFiles(files));
  expect(assembly.root).toBeTruthy();
});

it('writes a plugin starter that KeeCo assembles into a package whose entry loads the package itself', () => {
  const files = pluginStarterFiles({ packageName: 'my-plugin-7f3a', title: '我的插件' });
  expect(Object.keys(files).sort()).toEqual(['index.js', 'keeco.yaml', 'package.json']);
  const [resource] = [...parseManifest(files['keeco.yaml']!).resources.values()];
  expect(resource).toMatchObject({
    kind: 'Plugin',
    metadata: expect.objectContaining({
      name: 'my-plugin-7f3a',
      title: '我的插件',
      version: '0.1.0'
    })
  });
  expect(JSON.parse(files['package.json']!)).toMatchObject({
    name: 'my-plugin-7f3a',
    main: 'index.js',
    type: 'module'
  });
  const assembly = assembleManifestPackage(toFiles(files));
  expect(assembly.entries).toEqual([
    expect.objectContaining({ id: 'keeco-my-plugin-7f3a', name: 'my-plugin-7f3a' })
  ]);
  const supply = manifestPackageSupply(toFiles(files), assembly);
  expect(supply).toMatchObject({ format: 'bundle', packageKey: 'my-plugin-7f3a' });
  // The manifest declares the one tool the code registers, and names the entry that provides it.
  expect(resource.spec.operations).toMatchObject({
    hello: expect.objectContaining({ kind: 'tool', entry: 'keeco-my-plugin-7f3a' })
  });
  expect(files['index.js']).toContain("name: 'hello'");
});

it('writes a first manifest for a code directory that declares nothing yet', () => {
  const manifest = parseManifest(
    pluginManifestFile({
      packageName: '@acme/data-tools',
      title: 'Data tools',
      description: '格式化 JSON'
    })
  );
  const [resource] = [...manifest.resources.values()];
  // A resource name is a DNS name; the scope stays on the entry, which names the package as it is.
  expect(resource.metadata).toMatchObject({ name: 'data-tools', title: 'Data tools' });
  // The parser reads a document's patches as a list, whatever form the document used.
  expect(resource.spec).toMatchObject({
    patches: [{ insert: [{ id: 'keeco-data-tools', name: '@acme/data-tools' }] }]
  });
  expect(resource.spec.operations).toBeUndefined();
  expect(pluginResourceName('@acme/Not DNS!')).toMatch(/^plugin-[0-9a-f]{8}$/);
});

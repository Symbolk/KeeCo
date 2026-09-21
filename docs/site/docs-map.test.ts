import { createRequire } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createGlobalSidebar, createSectionSidebar, sections } = require('./docs-map.js');

describe('global documentation navigation', () => {
  it('exposes every content area through one shared sidebar', () => {
    const sidebar = createGlobalSidebar();

    expect(sidebar[0]).toEqual({ type: 'doc', id: 'index', label: '文档首页' });
    expect(sidebar.slice(1).map((item: { label: string }) => item.label)).toEqual([
      '中心管理台',
      '工作区管理台',
      '产品文档'
    ]);
    expect(sidebar.slice(1).every((item: { type: string }) => item.type === 'category')).toBe(true);
  });

  it('exposes only the requested top-level menus and nested agent/model entries', () => {
    const appSection = sections.find((section: { key: string }) => section.key === 'app');
    const sidebar = createSectionSidebar(appSection);

    expect(sidebar.map((item: { label: string }) => item.label)).toEqual([
      '更新日志',
      '智能体',
      '模型',
      'API Keys',
      'AI 工具',
      '扩展',
      '常见问题',
      '关于我们',
      '意见和反馈'
    ]);
    expect(sidebar[1].items.map((item: { label: string }) => item.label)).toEqual(['使用', '创作']);

    const modelsCategory = sidebar[2] as {
      type: string;
      label: string;
      link?: { type: string; id: string };
      items: Array<{ type: string; value?: string }>;
    };
    expect(modelsCategory.type).toBe('category');
    expect(modelsCategory.link).toEqual({ type: 'doc', id: 'app/models' });
    expect(modelsCategory.items).toEqual([
      { type: 'html', defaultStyle: true, value: 'model-docs-sidebar-mount' }
    ]);
    expect(sidebar[3]).toEqual({
      type: 'doc',
      id: 'app/api-keys',
      label: 'API Keys'
    });

    const appModelsDoc = appSection.groups.find((group: { key: string }) => group.key === 'models')
      ?.link as { id: string; hideProductAction?: boolean };
    expect(appModelsDoc?.id).toBe('app/models');
    expect(appModelsDoc?.hideProductAction).toBe(true);

    const appAboutDoc = appSection.groups.find((group: { key: string }) => group.key === 'about')
      ?.link as { id: string; hideProductAction?: boolean };
    expect(appAboutDoc?.id).toBe('app/index');
    expect(appAboutDoc?.hideProductAction).toBe(true);

    expect(sidebar[4].items.map((item: { label: string }) => item.label)).toEqual([
      'Codex',
      'Claude Code',
      'CodeBuddy',
      'Cursor',
      'OpenCode',
      'OpenClaw',
      'Qoder / Roo Code',
      'TRAE',
      'Cline',
      '其他工具'
    ]);
    expect(sidebar[5].items.map((item: { label: string }) => item.label)).toEqual([
      '插件',
      '技能',
      '记忆'
    ]);
  });

  it('does not expose the retired employee-surface name in product documentation', () => {
    const appSection = sections.find((section: { key: string }) => section.key === 'app');
    expect(appSection.label).not.toContain('员工端');
    expect(JSON.stringify(appSection.supplementalDocs)).not.toContain('员工端');

    const docsRoot = resolve(process.cwd(), '../docs/app');
    const markdownFiles = collectMarkdownFiles(docsRoot);
    for (const file of markdownFiles) {
      expect(readFileSync(file, 'utf8'), file).not.toContain('员工端');
    }

    const docsRootSource = readFileSync(resolve(process.cwd(), 'docs/src/theme/Root.js'), 'utf8');
    expect(docsRootSource).not.toContain('员工端文档');
  });

  it('contains no iframe bridge or role-specific documentation routing', () => {
    const experienceSource = readFileSync(
      resolve(process.cwd(), 'docs/src/components/DocsExperience.js'),
      'utf8'
    );
    const rootSource = readFileSync(resolve(process.cwd(), 'docs/src/theme/Root.js'), 'utf8');
    const cssSource = readFileSync(resolve(process.cwd(), 'docs/src/css/custom.css'), 'utf8');

    expect(experienceSource).not.toMatch(
      /postMessage|window\.parent|window\.top|docusaurus-data-mode/
    );
    expect(rootSource).not.toMatch(/LOGIN_CONTEXTS|readNavigationAccess|docusaurus-data-mode/);
    expect(cssSource).not.toMatch(/data-mode=['"]embed|docusaurus-data-mode/);
  });

  it('keeps the about-page positioning summary compact for short workspace viewports', () => {
    const source = readFileSync(resolve(process.cwd(), '../docs/app/index.md'), 'utf8');
    const positioningSection = source.match(/## 平台定位\s*([\s\S]*?)(?=\n## |\s*$)/)?.[1];

    expect(positioningSection).toContain('- **中心管理**：');
    expect(positioningSection).toContain('- **工作区管理**：');
    expect(positioningSection).toContain('- **个人使用**：');
    expect(positioningSection).not.toMatch(/^\|/m);
  });
});

function collectMarkdownFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = join(directory, entry.name);
    return entry.isDirectory()
      ? collectMarkdownFiles(target)
      : entry.name.endsWith('.md')
        ? [target]
        : [];
  });
}

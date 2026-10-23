import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { PluginDocumentationFile } from '@keeco/contracts';
const documentationKeys = JSON.parse(
  readFileSync(
    new URL('../../../packages/plugins/documentation/index.json', import.meta.url),
    'utf8'
  )
) as string[];

/** Explicit public documentation inventory, never an arbitrary filesystem browser.
 * Files are shipped with the package; current deployment docs are not historical
 * task evidence. Unknown package keys do not cause any filesystem access. */
const packages: Readonly<Record<string, string>> = {
  'agent-creator': 'agent-creator',
  'skill-creator': 'skill-creator',
  'agent-optimizer': 'agent-optimizer',
  'skill-optimizer': 'skill-optimizer'
};
export function bundledPluginDocumentation(packageKey: string): PluginDocumentationFile[] {
  const key = /^harness\.core\.host-adapter:\d+$/.test(packageKey)
    ? 'harness.host-adapter'
    : packageKey;
  const name = Object.hasOwn(packages, key) ? packages[key] : undefined;
  if (!name && !documentationKeys.includes(key)) return [];
  const files = name
    ? [
        { path: 'README.md', title: '插件说明' },
        { path: `skills/${name}/SKILL.md`, title: '技能指令' },
        { path: `skills/${name}/references/workflow.md`, title: '工作流程与结果解读' },
        { path: `skills/${name}/references/limits.md`, title: '权限、预算与限制' },
        { path: 'plugin.json', title: '插件清单' },
        { path: 'configuration.md', title: '配置逻辑与表单' }
      ]
    : [
        { path: 'README.md', title: '插件说明' },
        { path: 'configuration.md', title: '配置逻辑与表单' }
      ];
  return files.map(({ path, title }) => {
    const bytes = readFileSync(
      new URL(
        name
          ? `../../../packages/plugins/src/builtin/authoring/${name}/${path}`
          : `../../../packages/plugins/documentation/${key}/${path}`,
        import.meta.url
      )
    );
    if (bytes.byteLength > 128 * 1024) throw new Error('bundled_plugin_documentation_too_large');
    return {
      path,
      title: {
        zh: title,
        en:
          (
            {
              插件说明: 'Overview',
              技能指令: 'Skill instructions',
              工作流程与结果解读: 'Workflow and results',
              '权限、预算与限制': 'Permissions, budgets and limits',
              插件清单: 'Plugin manifest',
              配置逻辑与表单: 'Configuration'
            } as Record<string, string>
          )[title] ?? title
      },
      content: bytes.toString('utf8'),
      digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`
    };
  });
}

import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { PluginDocumentationFile } from '@keeco/contracts';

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
  if (!Object.hasOwn(packages, packageKey)) return [];
  const name = packages[packageKey]!;
  const files = [
    { path: 'README.md', title: '插件说明' },
    { path: `skills/${name}/SKILL.md`, title: '技能指令' },
    { path: `skills/${name}/references/workflow.md`, title: '工作流程与结果解读' },
    { path: `skills/${name}/references/limits.md`, title: '权限、预算与限制' },
    { path: 'plugin.json', title: '插件清单' }
  ];
  return files.map(({ path, title }) => {
    const bytes = readFileSync(
      new URL(`../../../packages/development-runtime/${name}/${path}`, import.meta.url)
    );
    if (bytes.byteLength > 128 * 1024) throw new Error('bundled_plugin_documentation_too_large');
    return {
      path,
      title,
      content: bytes.toString('utf8'),
      digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`
    };
  });
}

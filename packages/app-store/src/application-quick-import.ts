import { parseDocument } from 'yaml';
import { parseAgentSkill } from '@keeco/imports/agent-skill';
import { sha256Hex } from '@keeco/contracts/sha256';
import type { AppDefinition, AppPackageUpload } from '@keeco/contracts';
import { decodeAppPackageUpload, parseAppPackage, AppPackageError } from './app-package.js';
import { serializeAppDefinitionYaml } from './app-definition.js';

function definition(name: string, key: string, version: string): AppDefinition {
  return {
    schemaVersion: 1,
    key,
    version,
    kind: 'external',
    meta: { name, summary: '', publisher: { name: '本地添加' }, tags: [], categories: [] },
    components: [],
    capabilities: [],
    permissions: [],
    dependencies: [],
    entrypoints: [
      { key: 'manage', title: '管理', action: 'configure', target: { kind: 'application' } }
    ],
    requirements: {
      hosts: ['desktop'],
      connections: [],
      configurationSchema: { type: 'object', additionalProperties: false }
    }
  };
}
function packageOf(
  app: AppDefinition,
  files: { path: string; bytes: Uint8Array }[] = []
): AppPackageUpload {
  const packed = [
    { path: 'app.yaml', bytes: new TextEncoder().encode(serializeAppDefinitionYaml(app)) },
    ...files
  ];
  parseAppPackage(packed);
  return {
    files: packed.map((file) => ({
      path: file.path,
      base64: Buffer.from(file.bytes).toString('base64')
    }))
  };
}
export function createMcpApplication(name: string) {
  const app = definition(name, `local.mcp.${sha256Hex(name).slice(0, 24)}`, '1.0.0');
  app.meta.summary = '连接 MCP 服务并管理工具权限。';
  app.components = [{ key: 'server', driver: 'mcp', connection: 'server' }];
  app.requirements.connections = [
    {
      key: 'server',
      adapter: 'mcp',
      required: true,
      configurationSchema: { type: 'object', additionalProperties: false }
    }
  ];
  app.capabilities = [
    { key: 'tools', kind: 'discovery', component: 'server', exports: { mode: 'discover' } }
  ];
  app.entrypoints.push({
    key: 'use',
    title: '使用工具',
    action: 'use-in-session',
    capabilityKeys: ['tools']
  });
  return packageOf(app);
}
export function importSkillApplication(upload: AppPackageUpload, version: string) {
  const files = decodeAppPackageUpload(upload);
  const entry = files.find((file) => file.path === 'SKILL.md');
  if (!entry)
    throw new AppPackageError(
      'app_package_invalid',
      'SKILL.md',
      '请选择包含 SKILL.md 的技能目录。'
    );
  let skill;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(entry.bytes);
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
    const document = frontmatter ? parseDocument(frontmatter[1]!, { uniqueKeys: true }) : null;
    if (document?.errors.length) throw new Error('invalid frontmatter');
    const metadata = document?.toJS({ maxAliasCount: 32 });
    skill = parseAgentSkill(entry.bytes, String(metadata?.name ?? ''));
  } catch {
    throw new AppPackageError(
      'app_package_invalid',
      'SKILL.md',
      '技能名称、描述或文件头不符合 Agent Skills 规范。'
    );
  }
  const app = definition(skill.name, `local.skill.${sha256Hex(skill.name).slice(0, 24)}`, version);
  app.meta.summary = String(skill.metadata.description);
  app.components = [{ key: 'skill', driver: 'skill', entry: `skills/${skill.name}/SKILL.md` }];
  app.capabilities = [
    {
      key: 'skill',
      kind: 'instruction',
      title: skill.name,
      description: String(skill.metadata.description),
      implementation: { component: 'skill', export: 'instruction' },
      permissionKeys: []
    }
  ];
  app.entrypoints.push({
    key: 'use',
    title: '使用技能',
    action: 'use-in-session',
    capabilityKeys: ['skill']
  });
  return packageOf(
    app,
    files.map((file) => ({ ...file, path: `skills/${skill.name}/${file.path}` }))
  );
}

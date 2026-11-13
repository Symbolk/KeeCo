import { parseAgentPluginPackage } from '@keeco/imports';
import type { AppDefinition, AppPackageUpload } from '@keeco/contracts';
import { sha256Hex } from '@keeco/contracts/sha256';
import { decodeAppPackageUpload, parseAppPackage, AppPackageError } from './app-package.js';
import { serializeAppDefinitionYaml } from './app-definition.js';

/** Explicit native-format import, not an alternate application parser.
 * Original bytes are retained below upstream/; only app.yaml is authored here.
 * Connections are declarations: no server is contacted and no credential is approved. */
export function importAgentPluginApplication(
  upload: AppPackageUpload,
  identity: { key: string; version: string }
) {
  const files = decodeAppPackageUpload(upload);
  const parsed = parseAgentPluginPackage({
    market: 'agent-plugins',
    files: files.map(({ path, bytes }) => ({ path, content: bytes }))
  });
  if (!parsed.ok) throw new AppPackageError('app_package_invalid', 'plugin.json', parsed.error);
  const { pkg } = parsed;
  const diagnostics = [...pkg.diagnostics];
  const components: AppDefinition['components'] = [];
  const capabilities: AppDefinition['capabilities'] = [];
  const connections: AppDefinition['requirements']['connections'] = [];
  for (const skill of pkg.skills) {
    const key = `skill-${sha256Hex(skill.path).slice(0, 24)}`;
    components.push({ key, driver: 'skill', entry: `upstream/${skill.path}` });
    capabilities.push({
      key,
      kind: 'instruction',
      title: skill.name,
      description: String(skill.metadata['description']),
      implementation: { component: key, export: 'instruction' },
      permissionKeys: []
    });
  }
  for (const server of pkg.servers) {
    if (server.config.type === 'sse') {
      diagnostics.push({
        layer: 'admission',
        code: 'unsupported_mcp_transport',
        path: `mcp.json/mcpServers/${server.name}`,
        message: '旧 SSE 传输尚不支持；保留原始声明，不装配此服务。'
      });
      continue;
    }
    diagnostics.push({
      layer: 'admission',
      code: 'mcp_connection_approval_required',
      path: `mcp.json/mcpServers/${server.name}`,
      message: `MCP 服务 ${server.name} 需要在管理页单独配置连接并批准工具；不会自动执行包内命令或使用包内凭据。`
    });
    const key = `mcp-${sha256Hex(server.name).slice(0, 24)}`;
    components.push({ key, driver: 'mcp', connection: key });
    connections.push({
      key,
      adapter: 'mcp',
      required: true,
      configurationSchema: { type: 'object', additionalProperties: false }
    });
    capabilities.push({ key, kind: 'discovery', component: key, exports: { mode: 'discover' } });
  }
  if (!components.length)
    throw new AppPackageError(
      'app_package_invalid',
      'plugin.json',
      'No supported Skill or MCP component was discovered'
    );
  const author = pkg.manifest['author'];
  const publisher =
    author &&
    typeof author === 'object' &&
    'name' in author &&
    typeof author.name === 'string' &&
    author.name.trim()
      ? author.name
      : pkg.name;
  const definition: AppDefinition = {
    schemaVersion: 1,
    key: identity.key,
    version: identity.version,
    kind: 'external',
    origin: { format: 'agent-plugins', specVersion: '1.0.0', manifest: 'upstream/plugin.json' },
    meta: {
      name: pkg.name,
      summary:
        typeof pkg.manifest['description'] === 'string'
          ? pkg.manifest['description'].slice(0, 2000)
          : '',
      tags: [],
      categories: [],
      publisher: { name: publisher }
    },
    components,
    capabilities,
    entrypoints: [
      {
        key: 'use',
        title: '在会话中使用',
        action: 'use-in-session',
        capabilityKeys: capabilities.map(({ key }) => key)
      },
      { key: 'manage', title: '管理', action: 'configure', target: { kind: 'application' } }
    ],
    requirements: {
      hosts: ['desktop'],
      connections,
      configurationSchema: { type: 'object', additionalProperties: false }
    },
    permissions: [],
    dependencies: []
  };
  const packageFiles = [
    { path: 'app.yaml', bytes: new TextEncoder().encode(serializeAppDefinitionYaml(definition)) },
    ...files.map(({ path, bytes }) => ({ path: `upstream/${path}`, bytes }))
  ];
  parseAppPackage(packageFiles);
  return {
    package: {
      files: packageFiles.map(({ path, bytes }) => ({
        path,
        base64: Buffer.from(bytes).toString('base64')
      }))
    },
    diagnostics,
    originalVersion: pkg.originalVersion
  };
}

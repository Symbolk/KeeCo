import { pluginPackageTags } from './standard-plugin-catalog-entry.js';
import { documentAssetLocalization } from '@keeco/contracts';
import type { StandardRevision } from '@keeco/plugin-platform';
import { sessionCommandDefinitions } from '@keeco/plugins/builtin/session-commands';
import { projectPluginDisplay } from './plugin-display.js';
import { sha256Hex } from './plugin-http.js';
import { sessionCommandSupply } from './session-command-plugins.js';

/** The same immutable release identity serves the current catalog head and an
 * exact historical package detail. A newer import never rewrites these bytes. */
export function standardPluginDisplay(revision: StandardRevision): {
  releaseId: string;
  releaseDigest: string;
  release: Record<string, unknown>;
  display: Record<string, unknown>;
} {
  const command = sessionCommandDefinitions.some((d) => {
    const supply = sessionCommandSupply(d);
    return revision.packageKey === supply.packageKey && revision.digest === supply.digest;
  });
  const manifest = revision.originalManifest;
  const tags = pluginPackageTags(manifest);
  const bundle = revision.components.some((component) => component.kind === 'bundle-host');
  const sourceNamespace = bundle ? 'bundle' : 'agent-plugins';
  const name = typeof manifest['name'] === 'string' ? manifest['name'] : revision.packageKey;
  const summary = typeof manifest['description'] === 'string' ? manifest['description'] : '';
  const releaseId = `standard:${revision.packageId}`;
  const release: Record<string, unknown> = {
    schemaVersion: 'tlaic.plugin.release/v1',
    releaseId,
    ...(revision.originalVersion ? { version: revision.originalVersion } : {}),
    standardSequence: revision.sequence,
    product: {
      sourceNamespace,
      packageKey: revision.packageKey,
      name,
      summary,
      ...documentAssetLocalization(manifest),
      publisher: command ? 'KeeCo' : bundle ? 'Bundle package' : 'Agent Plugins package',
      publisherOrigin: command ? 'first-party' : 'third-party',
      sceneTags: command
        ? ['指令', 'Cordis']
        : tags.length
          ? tags
          : [...new Set(revision.components.map((component) => component.kind))],
      contracts: [...new Set(revision.components.map((component) => component.kind))]
    },
    standardPackage: { packageId: revision.packageId, digest: revision.digest }
  };
  const releaseDigest = `sha256:${sha256Hex(JSON.stringify(release))}`;
  const display = projectPluginDisplay(
    sourceNamespace,
    revision.packageKey,
    release,
    releaseId,
    releaseDigest,
    revision.createdAt
  );
  // Resolve only the logo declared by this immutable package. Do not turn an
  // arbitrary manifest URL into a network request when a conversation opens.
  const declaredIcon = manifest['icon'];
  if (typeof declaredIcon === 'string') {
    const path = declaredIcon.replace(/^\.\//, '');
    const asset = /\.(?:png|jpe?g|webp|gif|svg)$/i.test(path)
      ? revision.assets.find((file) => file.path === path)
      : undefined;
    const icon = asset
      ? '/api/v1/artifacts/' + encodeURIComponent(asset.artifactId) + '/content'
      : declaredIcon.length <= 48 * 1024 &&
          /^data:image\/(?:png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*$/u.test(declaredIcon)
        ? declaredIcon
        : undefined;
    if (icon) display['product'] = { ...(display['product'] as object), icon };
  }
  if (command) {
    display['product'] = {
      ...(display['product'] as object),
      distributionSource: 'bundled',
      delivery: 'builtin-static',
      documentation: `## 使用方式\n\n${summary}。\n\n启用后，会话输入框的 / 和 + 菜单会同步显示此指令。停用后两个入口同时移除，重新启用即可恢复。\n\n指令不会扩大模型、工具或资源的访问权限；执行仍受当前账号和会话授权约束。`
    };
    display['release'] = {
      ...(display['release'] as object),
      protocol: 'builtin',
      delivery: 'builtin-static',
      catalogOnly: true
    };
    display['context'] = { kind: 'public', installation: 'not-installed', health: 'unavailable' };
    display['actions'] = [];
  }
  return { releaseId, releaseDigest, release, display };
}

import { parsePluginPackageMetadata, pluginPackagePathSchema } from '@keeco/contracts';
import { contentDigest } from './formats/util.js';

/** Native and adapted DSH packages use the same durable contribution inventory as Agent Plugins. */
export function toBundlePackageSupply(input: readonly { path: string; content: Uint8Array }[]) {
  const files = input.map((file) => ({ ...file, content: Uint8Array.from(file.content) }));
  const paths = new Set<string>();
  const directories = new Set<string>();
  let total = 0;
  for (const file of files) {
    if (
      pluginPackagePathSchema.parse(file.path) !== file.path ||
      paths.has(file.path) ||
      file.path.startsWith('node_modules/')
    )
      throw new Error('Invalid Bundle file inventory');
    total += file.content.byteLength;
    if (
      file.content.byteLength > 8 * 1024 * 1024 ||
      total > 64 * 1024 * 1024 ||
      files.length > 4096
    )
      throw new Error('Bundle exceeds acquisition limits');
    paths.add(file.path);
    const segments = file.path.split('/');
    while (segments.length > 1) {
      segments.pop();
      directories.add(segments.join('/'));
    }
  }
  if ([...directories].some((path) => paths.has(path))) throw new Error('File is also a directory');
  const bytes = files.find((file) => file.path === 'package.json')?.content;
  if (!bytes) throw new Error('Bundle package.json is missing');
  const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  const metadata = parsePluginPackageMetadata(manifest);
  if (!metadata.name || !metadata.version || !metadata.runtime)
    throw new Error('Named and versioned Bundle/Profile metadata is required');
  if (metadata.format === 'dsh')
    throw new Error('Build and review a KeeCo target before installation');
  for (const patch of metadata.runtime.bundle?.patch ?? [])
    if (!paths.has(patch)) throw new Error(`Bundle patch is missing: ${patch}`);
  const bundle = metadata.runtime.bundle;
  if (bundle?.browserReads && bundle.browserPages) throw Error('Select a single browser contract');
  const browserReads = bundle?.browserReads ?? bundle?.browserPages;
  if (browserReads && !paths.has(browserReads))
    throw Error('Bundle browser read catalog is missing');
  const components: {
    id: string;
    kind: 'bundle-host' | 'client-module';
    name: string;
    assetPaths: string[];
    descriptor: Record<string, unknown>;
  }[] = [];
  const client = metadata.runtime.client;
  if (client) {
    if (client.platform !== 'web') throw new Error('Unsupported Client platform');
    const entry = pluginPackagePathSchema.parse(manifest.exports?.['./client']);
    if (!paths.has(entry) || !/\.[cm]?js$/.test(entry))
      throw new Error('Client export is missing or needs a build');
    const clientPaths = files
      .filter(
        (file) =>
          file.path === entry ||
          file.path.startsWith(entry.replace(/\.[cm]?js$/, '.')) ||
          !/\.[cm]?js$/.test(file.path)
      )
      .map((file) => file.path)
      .filter(
        (path) =>
          path !== 'package.json' &&
          path !== 'keeco.lock.json' &&
          !path.startsWith('.keeco-packages/') &&
          !metadata.runtime!.bundle?.patch.includes(path)
      );
    components.push({
      id: 'client',
      kind: 'client-module',
      name: metadata.name,
      assetPaths: clientPaths,
      descriptor: {
        moduleId: metadata.name,
        version: metadata.version,
        format:
          manifest.keecoTarget?.clientFormat === 'dsh-client-v1'
            ? 'dsh-client-v1'
            : 'keeco-client-v1',
        entry,
        dependencies: client.inject ?? [],
        external: client.external ?? []
      }
    });
  }
  components.push({
    id: 'host',
    kind: 'bundle-host',
    name: metadata.name,
    assetPaths: [...paths],
    descriptor: { format: 'bundle', metadata: metadata.runtime }
  });
  const assets = files.map((file) => ({
    ...file,
    digest: contentDigest(file.content),
    mediaType: file.path.endsWith('.json')
      ? 'application/json'
      : /\.[cm]?js$/.test(file.path)
        ? 'text/javascript'
        : 'application/octet-stream'
  }));
  return {
    format: 'bundle' as const,
    packageKey: metadata.name,
    originalVersion: metadata.version,
    originalManifest: manifest,
    digest: contentDigest(
      JSON.stringify({
        files: [...assets]
          .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
          .map((file) => [file.path, file.digest]),
        directories: [...directories].sort()
      })
    ),
    components,
    files: assets,
    directories: [...directories].sort(),
    diagnostics: []
  };
}

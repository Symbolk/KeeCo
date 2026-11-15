import { rcompare, valid, validRange } from 'semver';
import { z } from 'zod';
import {
  parsePluginPackageMetadata,
  pluginPackageNameSchema,
  type PluginPackageRequest
} from '@keeco/contracts';

// Protocol baseline: deepseek-ai/deepseek-harness@39163dd30f703a79079e2d2446545cff3c453738,
// packages/util/plugin-market-index. No upstream runtime is loaded by this decoder.
const text = z.string().refine((value) => value.trim().length > 0, 'Expected non-empty text');
const localized = z.union([
  text,
  z
    .record(z.string().regex(/^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/), text)
    .refine((value) => Object.hasOwn(value, 'en'), 'Localized text requires en')
]);
const exactVersion = z
  .string()
  .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/)
  .refine((value) => valid(value) !== null, 'Expected exact SemVer');
const directory = text.refine(
  (value) =>
    value
      .split('/')
      .every((part) => part !== '.' && part !== '..' && /^[A-Za-z0-9._@+-]+$/.test(part)),
  'Expected a contained relative package directory'
);

function httpUrl(value: string, canonicalGit = false): string {
  const url = new URL(value);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.href.includes('?') ||
    url.href.includes('#')
  )
    throw new Error('Source URLs require HTTP(S), without credentials, query or fragment');
  if (
    canonicalGit &&
    (url.protocol !== 'https:' ||
      value !== url.href ||
      !/^(?:\/[^/]+){2,}$/.test(url.pathname) ||
      /\.(tgz|tar\.gz)$/i.test(url.pathname))
  )
    throw new Error('Git sources require a canonical HTTPS repository URL');
  return url.href;
}
const sourceSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('npm'),
    registry: text.transform((value) => httpUrl(value)).optional()
  }),
  z.object({
    type: z.literal('git'),
    url: text.transform((value) => httpUrl(value, true)),
    commit: z.string().regex(/^[0-9a-f]{40}$/),
    path: directory.optional()
  })
]);
const engines = z.object({
  dsh: text
    .refine(
      (value) => !value.startsWith('workspace:') && validRange(value) !== null,
      'Expected a DSH SemVer range'
    )
    .optional()
});
const versionSchema = z.object({
  version: exactVersion,
  publishTimestamp: z.number().int().min(0).lt(1e11),
  source: sourceSchema,
  engines: engines.default({})
});
const declaration = z.object({ title: localized });
const declarations = z.record(text, declaration);
const indexMetadata = z
  .object({
    categories: declarations.default({}),
    labels: declarations.default({}),
    sortKeys: z.record(text, declaration.extend({ order: z.enum(['asc', 'desc']) })).default({})
  })
  .default({ categories: {}, labels: {}, sortKeys: {} });
const metadata = z
  .object({
    category: text.nullish(),
    keywords: z.array(z.string()).nullish(),
    labels: z.array(text).nullish(),
    sortKeys: z.record(text, z.number().finite().nullable()).nullish()
  })
  .nullish();
const pluginSchema = z.object({
  name: pluginPackageNameSchema,
  title: localized.optional(),
  description: localized.optional(),
  icon: text.optional(),
  author: text.optional(),
  homepage: text
    .transform((value) => {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Homepage requires HTTP(S)');
      return url.href;
    })
    .optional(),
  repository: z
    .object({
      url: text.transform((value) => httpUrl(value)),
      directory: directory.optional()
    })
    .optional(),
  metadata,
  versions: z.array(versionSchema).min(1)
});
const indexSchema = z.object({
  format: z.literal(1),
  title: localized,
  description: localized.optional(),
  metadata: indexMetadata,
  plugins: z.array(pluginSchema)
});

export type DshMarketSource = z.infer<typeof sourceSchema>;
export type DshMarketVersion = z.infer<typeof versionSchema>;
export type DshMarketMetadata = z.infer<typeof indexMetadata>;
export interface DshMarketPlugin extends Omit<z.infer<typeof pluginSchema>, 'metadata'> {
  metadata: {
    category?: string;
    keywords: string[];
    labels: string[];
    sortKeys: Record<string, number>;
  };
}
export interface DshMarketIndex extends Omit<z.infer<typeof indexSchema>, 'plugins'> {
  plugins: DshMarketPlugin[];
}
export interface DshInstallSource {
  readonly name: string;
  readonly version: string;
  readonly source: PluginPackageRequest['source'];
}

/** Publish only independently built DSH artifacts; source KeeCo coordinates are not install targets. */
export function buildDshMarketIndex(input: {
  title: string | Record<string, string>;
  indexUrl: string;
  releases: readonly {
    manifest: unknown;
    source: DshMarketSource;
    publishTimestamp: number;
  }[];
}): DshMarketIndex {
  const plugins = new Map<string, Record<string, unknown>>();
  for (const release of input.releases) {
    const metadata = parsePluginPackageMetadata(release.manifest);
    const manifest = release.manifest as Record<string, unknown>;
    const target = manifest['keecoTarget'] as Record<string, unknown> | undefined;
    if (
      !metadata.name ||
      !metadata.version ||
      metadata.format !== 'dsh' ||
      !metadata.runtime?.bundle ||
      target?.['target'] !== 'dsh'
    )
      throw new Error('Market export requires an independently built DSH Bundle target');
    const plugin = plugins.get(metadata.name) ?? {
      name: metadata.name,
      ...(typeof manifest['description'] === 'string' && manifest['description'].trim()
        ? { description: manifest['description'] }
        : {}),
      versions: []
    };
    (plugin['versions'] as unknown[]).push({
      version: metadata.version,
      publishTimestamp: release.publishTimestamp,
      source: release.source,
      engines: manifest['engines'] ?? {}
    });
    plugins.set(metadata.name, plugin);
  }
  return parseDshMarketIndex(
    { format: 1, title: input.title, plugins: [...plugins.values()] },
    input.indexUrl
  );
}

function unique(values: readonly string[], path: string): void {
  if (new Set(values).size !== values.length) throw new Error(`${path}: duplicate identity`);
}

function resolveIcon(value: string, indexUrl: URL): string {
  if (value.startsWith('data:')) {
    const match =
      /^data:image\/(?:svg\+xml|png|jpeg|webp);base64,((?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?)$/.exec(
        value
      );
    if (!match?.[1] || Buffer.from(match[1], 'base64').length > 32 * 1024)
      throw new Error('Inline icon must be supported base64 image data of at most 32 KiB');
    return value;
  }
  const url = new URL(value, indexUrl);
  if (url.protocol !== 'https:' && (url.origin === 'null' || url.origin !== indexUrl.origin))
    throw new Error('Icon must use HTTPS or the index origin');
  return url.href;
}

/** Decode a catalog without fetching packages or executing their install scripts. */
export function parseDshMarketIndex(value: unknown, indexUrl: string): DshMarketIndex {
  const base = new URL(indexUrl);
  const parsed = indexSchema.parse(value);
  unique(
    parsed.plugins.map((plugin) => plugin.name),
    'plugins'
  );
  return {
    ...parsed,
    plugins: parsed.plugins.map((plugin) => {
      unique(
        plugin.versions.map((version) => version.version),
        `${plugin.name}.versions`
      );
      const declared = (id: string, group: keyof DshMarketMetadata) => {
        if (!Object.hasOwn(parsed.metadata[group], id))
          throw new Error(`${plugin.name}.metadata.${group}: undeclared id ${JSON.stringify(id)}`);
      };
      const category = plugin.metadata?.category;
      if (category != null) declared(category, 'categories');
      const labels = plugin.metadata?.labels ?? [];
      unique(labels, `${plugin.name}.metadata.labels`);
      labels.forEach((id) => declared(id, 'labels'));
      const sortEntries = Object.entries(plugin.metadata?.sortKeys ?? {});
      for (const [id] of sortEntries) declared(id, 'sortKeys');
      const sortKeys = Object.fromEntries(
        sortEntries.filter((entry): entry is [string, number] => entry[1] !== null)
      );
      return {
        ...plugin,
        ...(plugin.icon === undefined ? {} : { icon: resolveIcon(plugin.icon, base) }),
        versions: plugin.versions.toSorted((a, b) => rcompare(a.version, b.version)),
        metadata: {
          ...(category == null ? {} : { category }),
          keywords: plugin.metadata?.keywords ?? [],
          labels,
          sortKeys
        }
      };
    })
  };
}

/** Return structured acquisition data, never a catalog-provided shell command. */
export function dshInstallSource(plugin: DshMarketPlugin, version: string): DshInstallSource {
  const selected = plugin.versions.find((entry) => entry.version === version);
  if (!selected) throw new Error(`Market version ${plugin.name}@${version} was not found`);
  const source = selected.source;
  return {
    name: plugin.name,
    version,
    source:
      source.type === 'npm'
        ? { type: 'npm', ...(source.registry !== undefined ? { registry: source.registry } : {}) }
        : {
            type: 'git',
            url: source.url,
            commit: source.commit,
            ...(source.path !== undefined ? { path: source.path } : {})
          }
  };
}

export function verifyDshBundleSource(target: DshInstallSource, manifest: unknown) {
  const metadata = parsePluginPackageMetadata(manifest);
  if (metadata.name !== target.name || metadata.version !== target.version)
    throw new Error('Fetched package identity differs from the selected market version');
  if (!metadata.runtime?.bundle) throw new Error('Fetched package does not declare a Bundle');
  return metadata;
}

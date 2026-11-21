import { ASSET_I18N_NAMESPACE } from './asset-localization.js';
import { encodeBase64Text } from './base64.js';
import { pluginPackagePathSchema } from './plugin-definition.js';

const imageTypes: Record<string, string> = {
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  ico: 'image/x-icon'
};

type ResourceIcon = { src: string } | { path: string; mediaType: string };

/** Interpret an author reference without fetching a URL or reading the host filesystem. */
export function parseResourceIcon(value: unknown): ResourceIcon | undefined {
  if (typeof value !== 'string') return;
  const icon = value.trim();
  if (/^<svg(?:\s|\/?>)/u.test(icon) && /(?:<\/svg>|\/>)$/u.test(icon)) {
    const src = 'data:image/svg+xml;base64,' + encodeBase64Text(new TextEncoder().encode(icon));
    if (src.length <= 48 * 1024) return { src };
    return;
  }
  if (
    icon.length <= 48 * 1024 &&
    /^data:image\/(?:svg\+xml|png|jpeg|webp|gif|avif|x-icon);base64,(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(
      icon
    ) &&
    !icon.endsWith(',')
  )
    return { src: icon };
  if (/^https?:\/\/[^/\s\\]/iu.test(icon) && !/[\s\\]/u.test(icon) && URL.canParse(icon)) {
    const url = new URL(icon);
    if (url.hostname && !url.username && !url.password) return { src: url.href };
    return;
  }
  const file = pluginPackagePathSchema.safeParse(icon);
  if (!file.success || /[?#]/u.test(file.data)) return;
  const ext = /\.([a-z0-9]+)$/iu.exec(file.data)?.[1]?.toLowerCase();
  if (ext && Object.hasOwn(imageTypes, ext))
    return { path: file.data, mediaType: imageTypes[ext]! };
}

/** The browser preview and uninstalled offers have package bytes, without artifact IDs. */
export function packageIconSource(files: readonly { path: string; content: Uint8Array }[]) {
  const bytes = new Map(files.map((file) => [file.path, file.content]));
  const cache = new Map<string, string>();
  return (icon: ResourceIcon) => {
    if ('src' in icon) return icon.src;
    const cached = cache.get(icon.path);
    if (cached) return cached;
    const content = bytes.get(icon.path);
    if (!content) return undefined;
    const src = 'data:' + icon.mediaType + ';base64,' + encodeBase64Text(content);
    cache.set(icon.path, src);
    return src;
  };
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function documentResourceIcons(manifest: Record<string, unknown>) {
  return record(record(record(manifest.extensions)?.[ASSET_I18N_NAMESPACE])?.icons);
}

export function releaseIconReferences(revision: {
  originalManifest: Record<string, unknown>;
  components: readonly { kind: string; descriptor?: Record<string, unknown> }[];
}) {
  return (
    record(revision.components.find((part) => part.kind === 'bundle-host')?.descriptor?.icons) ??
    documentResourceIcons(revision.originalManifest) ?? { root: revision.originalManifest.icon }
  );
}

/** Resolve catalog paths against this revision's retained artifacts. */
export function pluginReleaseIcons(
  revision: {
    packageId?: string;
    originalManifest: Record<string, unknown>;
    components: readonly { kind: string; descriptor?: Record<string, unknown> }[];
    assets?: readonly { path: string; artifactId: string }[];
  },
  files?: readonly { path: string; content: Uint8Array }[]
): Record<string, string> {
  const icons = releaseIconReferences(revision);
  const fromPackage = files && !revision.assets?.length ? packageIconSource(files) : undefined;
  const assets = new Map(revision.assets?.map((asset) => [asset.path, asset.artifactId]));
  return Object.fromEntries(
    Object.entries(icons).flatMap(([key, value]) => {
      const icon = parseResourceIcon(value);
      if (!icon) return [];
      if ('src' in icon) return [[key, icon.src]];
      const asset = assets.get(icon.path);
      const src =
        asset && revision.packageId
          ? '/api/v1/standard-plugins/packages/' +
            encodeURIComponent(revision.packageId) +
            '/icons/' +
            encodeURIComponent(asset)
          : fromPackage?.(icon);
      return src ? [[key, src]] : [];
    })
  );
}

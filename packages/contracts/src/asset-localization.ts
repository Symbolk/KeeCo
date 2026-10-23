import { z } from 'zod';

export const ASSET_SOURCE_TEXT = Symbol('asset-source-text');
export type LocalizedText = { zh?: string | undefined; en?: string | undefined };
/** Strings are accepted only when reading pre-localization documents. */
export type AssetText = string | LocalizedText;
export const localizedTextSchema = (max = 8000) =>
  z.strictObject({
    zh: z.string().trim().max(max).optional(),
    en: z.string().trim().max(max).optional()
  });
export const compatibleTextSchema = (max = 8000) =>
  z.union([z.string().max(max), localizedTextSchema(max)]);
export const assetLocalizationShape = {
  name: localizedTextSchema(200).optional(),
  label: localizedTextSchema(200).optional(),
  description: localizedTextSchema().optional(),
  summary: localizedTextSchema(1000).optional()
};
export const assetLocalizationSchema = z.strictObject(assetLocalizationShape);
export type AssetLocalization = z.infer<typeof assetLocalizationSchema>;
export type AssetPresentation = {
  name?: AssetText | undefined;
  description?: AssetText | undefined;
  summary?: AssetText | undefined;
  displayName?: AssetText | undefined;
  title?: AssetText | undefined;
};
const first = (...values: (string | undefined)[]) => values.find((value) => value?.trim()) ?? '';
export function localizedText(
  value: AssetText | undefined,
  language = 'zh-CN',
  original?: string
): string {
  if (typeof value === 'string') return value;
  const key = language.toLowerCase().startsWith('en') ? 'en' : 'zh';
  return first(value?.[key], original, value?.[key === 'en' ? 'zh' : 'en']);
}
/** Pure, idempotent migration. Legacy scalar text migrates into its previous default locale. */
type Migrated<T> = AssetLocalization &
  (T extends { name: AssetText } ? { name: LocalizedText } : unknown) &
  (T extends { description: AssetText } ? { description: LocalizedText } : unknown);
export function assetLocalization<T>(value: T): Migrated<T>;
export function assetLocalization(value: unknown): AssetLocalization {
  const source =
    value && typeof value === 'object' && ASSET_SOURCE_TEXT in value
      ? (value as { [ASSET_SOURCE_TEXT]: unknown })[ASSET_SOURCE_TEXT]
      : value;
  if (source == null) return {};
  if (typeof source !== 'object' || Array.isArray(source))
    throw new TypeError('Asset metadata must be an object');
  const input = source as Record<string, unknown>;
  const original =
    input.originalText && typeof input.originalText === 'object'
      ? (input.originalText as Record<string, unknown>)
      : {};
  const result: AssetLocalization = {};
  for (const field of ['name', 'label', 'description', 'summary'] as const) {
    const raw = input[field] ?? original[field];
    const legacyZh = input[field + 'Zh'];
    const legacyEn = input[field + 'En'];
    if (raw === undefined && legacyZh === undefined && legacyEn === undefined) continue;
    // Pre-localization KeeCo text uses its original default (Simplified Chinese).
    // This preserves the source verbatim; it is not an automatically produced translation.
    result[field] = localizedTextSchema(
      field === 'name' ? 200 : field === 'summary' ? 1000 : 8000
    ).parse({
      ...(typeof raw === 'string' ? { zh: raw } : {}),
      ...(legacyZh === undefined ? {} : { zh: legacyZh }),
      ...(legacyEn === undefined ? {} : { en: legacyEn }),
      ...(raw && typeof raw === 'object' ? raw : {})
    });
    if (
      raw !== undefined &&
      typeof raw !== 'string' &&
      (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    )
      throw new TypeError('Invalid localized text');
  }
  return result;
}
/** Field-wise patch merge: editing English never discards Chinese. Empty text clears one translation. */
export function mergeAssetLocalization(current: unknown, patch: unknown): AssetLocalization {
  const base = assetLocalization(current),
    next = assetLocalization(patch);
  return {
    ...base,
    ...next,
    ...Object.fromEntries(
      ['name', 'label', 'description', 'summary']
        .filter((k) => k in base || k in next)
        .map((k) => [
          k,
          { ...(base[k as 'name'] as LocalizedText), ...(next[k as 'name'] as LocalizedText) }
        ])
    )
  };
}
export function localizedAsset(asset: AssetPresentation, language: string) {
  const data = assetLocalization(asset);
  return {
    name: localizedText(
      data.name,
      language,
      first(localizedText(asset.displayName, language), localizedText(asset.title, language))
    ),
    description: localizedText(
      data.description,
      language,
      first(localizedText(data.summary, language))
    ),
    summary: localizedText(data.summary, language, undefined)
  };
}
export function assetSearchText(asset: AssetPresentation): string {
  const data = assetLocalization(asset);
  return [data.name, data.description, data.summary, asset.displayName, asset.title]
    .flatMap((value) => (typeof value === 'object' && value ? Object.values(value) : [value]))
    .filter(Boolean)
    .join(' ')
    .toLocaleLowerCase();
}
/** External protocol fields remain untouched; their extension is adapted into KeeCo display metadata. */
export function documentAssetLocalization(value: unknown): AssetLocalization {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const doc = value as Record<string, unknown>;
  const extensions = doc['extensions'] as Record<string, unknown> | undefined;
  const metadata = doc['metadata'];
  return mergeAssetLocalization(
    mergeAssetLocalization(doc, metadata && typeof metadata === 'object' ? metadata : {}),
    extensions?.['keeco.localization']
  );
}

/** Old signed documents retain their exact localization wire shape and digest. New writes use assetLocalization. */
export function historicalAssetLocalization(
  value: unknown
): AssetLocalization & Record<string, unknown> {
  const input = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const result: Record<string, unknown> = {};
  // This decoder is exclusively for verifying immutable bytes written by previous releases.
  for (const field of ['nameZh', 'nameEn', 'descriptionZh', 'descriptionEn', 'originalText']) {
    if (input[field] !== undefined) result[field] = input[field];
  }
  for (const field of Object.keys(assetLocalizationShape)) {
    if (input[field] && typeof input[field] === 'object') result[field] = input[field];
  }
  return result as AssetLocalization & Record<string, unknown>;
}

/** Mutable catalog records only. Never apply to immutable revisions or signed package bytes. */
export function migrateAssetRecord<T extends object>(value: T): T & AssetLocalization {
  const raw = value as Record<string, unknown>;
  const result = {
    ...value,
    ...assetLocalization({
      ...raw,
      ...(raw.name === undefined && raw.displayName !== undefined ? { name: raw.displayName } : {})
    })
  } as T & AssetLocalization;
  for (const key of [
    'nameZh',
    'nameEn',
    'descriptionZh',
    'descriptionEn',
    'labelZh',
    'labelEn',
    'summaryZh',
    'summaryEn',
    'originalText',
    'displayName'
  ])
    delete (result as Record<string, unknown>)[key];
  return result;
}

/** Upgrade mutable authoring documents before saving. Verification never calls this adapter. */
export function migrateAssetDocument<T>(value: T): T {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const result = structuredClone(value) as Record<string, unknown>;
  if (result.metadata && typeof result.metadata === 'object') {
    const metadata = result.metadata as Record<string, unknown>;
    result.metadata = migrateAssetRecord({
      ...metadata,
      ...(metadata.name === undefined && metadata.displayName !== undefined
        ? { name: metadata.displayName }
        : {})
    });
    delete (result.metadata as Record<string, unknown>).displayName;
  }
  const text = (raw: unknown) => assetLocalization({ description: raw }).description;
  if (result.conversation && typeof result.conversation === 'object') {
    const conversation = result.conversation as Record<string, unknown>;
    if (conversation.greeting !== undefined) conversation.greeting = text(conversation.greeting);
    if (Array.isArray(conversation.suggestedQuestions))
      conversation.suggestedQuestions = conversation.suggestedQuestions.map(text);
  }
  const graph = result.graph as { nodes?: Record<string, unknown>[] } | undefined;
  for (const node of graph?.nodes ?? [])
    if (node.displayName !== undefined) node.displayName = text(node.displayName);
  const experience = result.experience as { surfaces?: Record<string, unknown>[] } | undefined;
  for (const surface of experience?.surfaces ?? [])
    if (surface.title !== undefined) surface.title = text(surface.title);
  return result as T;
}

/** Boundary adapter for tool declarations and historical call presentation. */
export function migrateToolDisplay<T extends object>(value: T) {
  const raw = value as Record<string, unknown>;
  const result = {
    ...migrateAssetRecord(value),
    provider: assetLocalization({ name: raw.providerLabel ?? raw.provider }).name ?? {},
    operation: assetLocalization({ name: raw.operationLabel ?? raw.operation }).name ?? {}
  };
  delete (result as Record<string, unknown>).providerLabel;
  delete (result as Record<string, unknown>).operationLabel;
  return result;
}
export function readSessionActivityText(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const result = migrateAssetRecord(value as Record<string, unknown>);
  if (result.toolDisplay && typeof result.toolDisplay === 'object')
    result.toolDisplay = migrateToolDisplay(result.toolDisplay);
  return result;
}

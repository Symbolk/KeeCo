import type { SkillAssetKindView, SkillManifestView } from '@tlaic/shared/api';

/**
 * Pure draft model for the admin skill revision editor. Mirrors the backend
 * domain rules (modules/skills/domain/skill.go) so obviously-invalid drafts
 * fail in the form instead of as a 400 from CreateRevision.
 */

export const SKILL_ENTRY_PATH = 'SKILL.md';

export const SKILL_INSTRUCTION_LIMIT_BYTES = 64 * 1024;
export const SKILL_ASSET_LIMIT_BYTES = 512 * 1024;
export const SKILL_ASSET_LIMIT_COUNT = 64;
export const SKILL_REFERENCE_TOTAL_LIMIT_BYTES = 4 * 1024 * 1024;

export const SKILL_ASSET_MEDIA_TYPES: Record<SkillAssetKindView, readonly string[]> = {
  instruction: ['text/markdown'],
  reference: ['text/markdown', 'text/plain', 'application/json'],
  code: [
    'text/x-python',
    'text/x-shellscript',
    'text/javascript',
    'text/x-go',
    'text/x-sql',
    'text/plain'
  ]
};

export interface SkillAssetDraft {
  path: string;
  kind: 'reference' | 'code';
  mediaType: string;
  content: string;
}

export interface SkillRevisionDraftValues {
  instruction: string;
  inputSchema: string;
  outputSchema: string;
  pluginKeys: string[];
  operations: string[];
  assets: SkillAssetDraft[];
}

export interface UploadedSkillAssetMeta {
  contentDigest: string;
  sizeBytes: number;
}

export interface SkillRevisionUploadDigests {
  instruction: UploadedSkillAssetMeta;
  inputSchema: UploadedSkillAssetMeta;
  outputSchema: UploadedSkillAssetMeta;
  assets: UploadedSkillAssetMeta[];
}

const NORMALIZED_IDENTIFIER_PATTERN = /^[a-z][a-z0-9_.-]{0,127}$/;
const ASSET_PATH_PATTERN = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;

/** Paths made only of dots (including traversal segments) never resolve. */
export function isValidSkillAssetPath(path: string): boolean {
  if (!ASSET_PATH_PATTERN.test(path) || path.length > 128) return false;
  return path.split('/').every((segment) => segment !== '.' && segment !== '..');
}

export function isValidSkillKey(key: string): boolean {
  return NORMALIZED_IDENTIFIER_PATTERN.test(key);
}

export function byteSize(content: string): number {
  return new TextEncoder().encode(content).length;
}

/** First domain violation of a draft, or undefined when the draft is valid. */
export function validateSkillRevisionDraft(values: SkillRevisionDraftValues): string | undefined {
  const instruction = values.instruction ?? '';
  if (!instruction.trim()) return '指令正文（SKILL.md）不能为空';
  if (byteSize(instruction) > SKILL_INSTRUCTION_LIMIT_BYTES) {
    return `指令正文不能超过 ${SKILL_INSTRUCTION_LIMIT_BYTES} 字节`;
  }

  for (const [label, schema] of [
    ['输入 Schema', values.inputSchema],
    ['输出 Schema', values.outputSchema]
  ] as const) {
    const body = (schema ?? '').trim();
    if (!body) return `${label}不能为空`;
    try {
      JSON.parse(body);
    } catch {
      return `${label}必须是合法 JSON`;
    }
  }

  const operations = (values.operations ?? []).filter((item) => item.trim().length > 0);
  if (operations.length === 0) return '至少声明一个操作（operations）';
  if (operations.length > 256) return '操作数量不能超过 256';
  if (operations.some((item) => !NORMALIZED_IDENTIFIER_PATTERN.test(item))) {
    return '操作名只能包含小写字母、数字、点、下划线和短横线，且以字母开头';
  }

  const pluginKeys = (values.pluginKeys ?? []).filter((item) => item.trim().length > 0);
  if (pluginKeys.length > 256) return '插件依赖数量不能超过 256';
  if (pluginKeys.some((item) => !NORMALIZED_IDENTIFIER_PATTERN.test(item))) {
    return '插件依赖键只能包含小写字母、数字、点、下划线和短横线，且以字母开头';
  }

  const assets = values.assets ?? [];
  if (assets.length + 1 > SKILL_ASSET_LIMIT_COUNT) {
    return `资产数量（含指令入口）不能超过 ${SKILL_ASSET_LIMIT_COUNT}`;
  }

  const seenPaths = new Set<string>([SKILL_ENTRY_PATH]);
  let referenceTotal = 0;
  for (const asset of assets) {
    const path = (asset.path ?? '').trim();
    if (!path) return '资产路径不能为空';
    if (!isValidSkillAssetPath(path)) {
      return `资产路径 “${path}” 不合法：仅限字母、数字、点、下划线、短横线和目录分隔，且不得包含 . 或 .. 段`;
    }
    if (seenPaths.has(path)) return `资产路径重复：“${path}”`;
    seenPaths.add(path);

    const mediaTypes = SKILL_ASSET_MEDIA_TYPES[asset.kind];
    if (!mediaTypes?.includes(asset.mediaType)) {
      return `资产 “${path}” 的媒体类型不在 ${asset.kind} 白名单内`;
    }

    const content = asset.content ?? '';
    if (!content) return `资产 “${path}” 内容不能为空`;
    if (byteSize(content) > SKILL_ASSET_LIMIT_BYTES) {
      return `资产 “${path}” 不能超过 ${SKILL_ASSET_LIMIT_BYTES} 字节`;
    }
    if (asset.kind === 'reference') referenceTotal += byteSize(content);
  }
  if (referenceTotal > SKILL_REFERENCE_TOTAL_LIMIT_BYTES) {
    return `参考资产总量不能超过 ${SKILL_REFERENCE_TOTAL_LIMIT_BYTES} 字节`;
  }

  return undefined;
}

/**
 * Assemble the manifest v2 closure from the draft and the digests the asset
 * upload channel returned. The manifest digest on the server closes over
 * every asset digest, so the revision pins exactly the uploaded bytes.
 */
export function buildSkillRevisionManifest(
  values: SkillRevisionDraftValues,
  digests: SkillRevisionUploadDigests
): SkillManifestView {
  return {
    schemaVersion: 'skill-manifest.tlaic.io/v2',
    entry: SKILL_ENTRY_PATH,
    inputSchemaDigest: digests.inputSchema.contentDigest,
    outputSchemaDigest: digests.outputSchema.contentDigest,
    pluginKeys: [...new Set((values.pluginKeys ?? []).map((key) => key.trim()))].filter(Boolean),
    operations: [...new Set((values.operations ?? []).map((operation) => operation.trim()))].filter(
      Boolean
    ),
    assets: [
      {
        path: SKILL_ENTRY_PATH,
        kind: 'instruction',
        mediaType: 'text/markdown',
        contentDigest: digests.instruction.contentDigest,
        sizeBytes: digests.instruction.sizeBytes
      },
      ...(values.assets ?? []).map((asset, index) => ({
        path: asset.path.trim(),
        kind: asset.kind,
        mediaType: asset.mediaType,
        contentDigest: digests.assets[index]!.contentDigest,
        sizeBytes: digests.assets[index]!.sizeBytes
      }))
    ]
  };
}

/** The uploads a draft needs, in submission order (entry, schemas, assets). */
export function skillRevisionUploadPlan(
  values: SkillRevisionDraftValues
): { label: string; content: string; mediaType: string }[] {
  return [
    { label: '指令正文', content: values.instruction, mediaType: 'text/markdown' },
    { label: '输入 Schema', content: values.inputSchema, mediaType: 'application/json' },
    { label: '输出 Schema', content: values.outputSchema, mediaType: 'application/json' },
    ...(values.assets ?? []).map((asset) => ({
      label: `资产 ${asset.path}`,
      content: asset.content,
      mediaType: asset.mediaType
    }))
  ];
}

const SKILL_ASSET_EXTENSION_HINTS: ReadonlyMap<
  string,
  { kind: 'reference' | 'code'; mediaType: string }
> = new Map([
  ['md', { kind: 'reference', mediaType: 'text/markdown' }],
  ['markdown', { kind: 'reference', mediaType: 'text/markdown' }],
  ['txt', { kind: 'reference', mediaType: 'text/plain' }],
  ['json', { kind: 'reference', mediaType: 'application/json' }],
  ['py', { kind: 'code', mediaType: 'text/x-python' }],
  ['sh', { kind: 'code', mediaType: 'text/x-shellscript' }],
  ['bash', { kind: 'code', mediaType: 'text/x-shellscript' }],
  ['js', { kind: 'code', mediaType: 'text/javascript' }],
  ['mjs', { kind: 'code', mediaType: 'text/javascript' }],
  ['go', { kind: 'code', mediaType: 'text/x-go' }],
  ['sql', { kind: 'code', mediaType: 'text/x-sql' }]
]);

/**
 * Infer the asset kind and whitelisted media type from a file name, so an
 * attached file lands in a valid draft without manual classification. Falls
 * back to a plain-text reference the author can adjust.
 */
export function inferSkillAssetDraft(fileName: string): {
  path: string;
  kind: 'reference' | 'code';
  mediaType: string;
} {
  const name = fileName.replace(/\\/g, '/').split('/').pop() ?? fileName;
  const extension = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  const hint = SKILL_ASSET_EXTENSION_HINTS.get(extension) ?? {
    kind: 'reference' as const,
    mediaType: 'text/plain'
  };
  return { path: name, ...hint };
}

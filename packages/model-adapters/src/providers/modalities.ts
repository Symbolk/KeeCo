import type { ContentModality } from './catalog.js';

const IMAGE_TYPES = new Set(['image_url', 'image', 'input_image', 'output_image', 'input_file']);
const AUDIO_TYPES = new Set(['input_audio', 'audio', 'output_audio']);
const DOCUMENT_TYPES = new Set(['document', 'file']);
const REASONING_TYPES = new Set(['reasoning', 'thinking']);
const SEARCH_TYPES = new Set([
  'web_search',
  'web_search_20250305',
  'google_search',
  'web_search_tool'
]);

export interface RequestInspection {
  modalities: ContentModality[];
  hasTools: boolean;
  hasReasoning: boolean;
  hasWebSearch: boolean;
  /**
   * True when translating to another language protocol would drop or invent
   * fields. Native passthrough is required.
   */
  nativeRequired: boolean;
}

function add(set: Set<ContentModality>, modality: ContentModality): void {
  set.add(modality);
}

function walk(value: unknown, visit: (record: Record<string, unknown>) => void): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) walk(item, visit);
    return;
  }
  const record = value as Record<string, unknown>;
  visit(record);
  for (const nested of Object.values(record)) walk(nested, visit);
}

/**
 * Inspect a native MaaS/Coding Agent body. Does not rewrite or drop parts.
 */
export function inspectRequest(body: unknown): RequestInspection {
  const modalities = new Set<ContentModality>(['text']);
  let hasTools = false;
  let hasReasoning = false;
  let hasWebSearch = false;
  walk(body, (record) => {
    const type = typeof record['type'] === 'string' ? record['type'] : '';
    if (
      IMAGE_TYPES.has(type) ||
      record['image_url'] !== undefined ||
      record['inlineData'] !== undefined
    )
      add(modalities, 'image');
    if (AUDIO_TYPES.has(type) || record['input_audio'] !== undefined) add(modalities, 'audio');
    if (record['fileData'] !== undefined) add(modalities, 'image');
    if (DOCUMENT_TYPES.has(type)) add(modalities, 'document');
    if (REASONING_TYPES.has(type) || record['thinking'] !== undefined) hasReasoning = true;
    if (
      SEARCH_TYPES.has(type) ||
      record['web_search'] !== undefined ||
      record['web_search_options'] !== undefined
    )
      hasWebSearch = true;
    if (
      record['tool_calls'] !== undefined ||
      record['tool_use'] !== undefined ||
      record['functionCall'] !== undefined ||
      type === 'function' ||
      type === 'function_call' ||
      type === 'tool_use'
    )
      hasTools = true;
    if (Array.isArray(record['tools']) && record['tools'].length) hasTools = true;
  });
  if (hasWebSearch) hasTools = true;
  const list = [...modalities];
  const nonText = list.some((item) => item !== 'text');
  return {
    modalities: list,
    hasTools,
    hasReasoning,
    hasWebSearch,
    nativeRequired: nonText || hasReasoning || hasWebSearch
  };
}

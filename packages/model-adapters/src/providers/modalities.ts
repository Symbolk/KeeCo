import type { ContentModality } from './catalog.js';
export interface RequestInspection {
  modalities: ContentModality[];
  hasTools: boolean;
  hasReasoning: boolean;
  hasWebSearch: boolean;
  nativeRequired: boolean;
}
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** Inspect protocol content positions only; tool arguments and schemas are opaque business data. */
export function inspectRequest(body: unknown): RequestInspection {
  const root = object(body);
  const modalities = new Set<ContentModality>(['text']);
  let hasTools = Array.isArray(root['tools']) && root['tools'].length > 0;
  let hasReasoning = root['thinking'] !== undefined || root['reasoning'] !== undefined;
  let hasWebSearch = root['web_search_options'] !== undefined;
  const mime = (value: unknown) => {
    if (typeof value !== 'string') return;
    modalities.add(
      value.startsWith('image/')
        ? 'image'
        : value.startsWith('audio/')
          ? 'audio'
          : value.startsWith('video/')
            ? 'video'
            : 'document'
    );
  };
  const content = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(content);
      return;
    }
    const block = object(value);
    const type = block['type'];
    if (
      ['image_url', 'image', 'input_image', 'output_image'].includes(String(type)) ||
      block['image_url'] !== undefined
    )
      modalities.add('image');
    if (
      ['input_audio', 'audio', 'output_audio'].includes(String(type)) ||
      block['input_audio'] !== undefined
    )
      modalities.add('audio');
    if (
      ['video', 'video_url', 'input_video'].includes(String(type)) ||
      block['video_url'] !== undefined
    )
      modalities.add('video');
    if (['file', 'input_file', 'document'].includes(String(type))) modalities.add('document');
    for (const key of ['inlineData', 'fileData', 'inline_data', 'file_data']) {
      const data = object(block[key]);
      mime(data['mimeType'] ?? data['mime_type']);
    }
    if (['reasoning', 'thinking'].includes(String(type))) hasReasoning = true;
    if (
      block['tool_calls'] !== undefined ||
      block['functionCall'] !== undefined ||
      block['functionResponse'] !== undefined ||
      ['tool_use', 'tool_result', 'function_call', 'function_call_output'].includes(String(type))
    )
      hasTools = true;
    // Never recurse into input/arguments on a tool call.
    for (const key of ['content', 'parts', 'output'])
      if (block[key] !== undefined) content(block[key]);
  };
  for (const key of ['messages', 'input', 'contents', 'system']) content(root[key]);
  for (const tool of Array.isArray(root['tools']) ? root['tools'] : []) {
    const item = object(tool);
    if (
      String(item['type'] ?? '').startsWith('web_search') ||
      item['google_search'] !== undefined ||
      item['googleSearch'] !== undefined
    )
      hasWebSearch = true;
  }
  hasTools ||= hasWebSearch;
  return {
    modalities: [...modalities],
    hasTools,
    hasReasoning,
    hasWebSearch,
    nativeRequired: modalities.size > 1 || hasReasoning || hasWebSearch
  };
}

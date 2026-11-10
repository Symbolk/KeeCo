import type { ModelContentPart } from './messages.js';

/** Structured tool receipts may carry owned attachments, never executable native extensions. */
export function toolMediaParts(value: unknown): ModelContentPart[] {
  if (!value || typeof value !== 'object' || !('modelContentParts' in value)) return [];
  const parts = value.modelContentParts;
  if (!Array.isArray(parts)) throw new Error('invalid_tool_media');
  return parts.map((part: unknown) => {
    if (!part || typeof part !== 'object') throw new Error('invalid_tool_media');
    const item = part as Record<string, unknown>;
    if (item['type'] === 'text' && typeof item['text'] === 'string')
      return { type: 'text', text: item['text'] };
    const source = item['source'] as Record<string, unknown> | undefined;
    if (
      !['image', 'audio', 'video', 'file'].includes(String(item['type'])) ||
      !source ||
      source['kind'] !== 'attachment' ||
      typeof source['attachmentId'] !== 'string' ||
      !source['attachmentId'] ||
      typeof source['mediaType'] !== 'string'
    )
      throw new Error('invalid_tool_media');
    if (
      source['digest'] !== undefined &&
      (typeof source['digest'] !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(source['digest']))
    )
      throw new Error('invalid_tool_media');
    return {
      type: item['type'] as 'image' | 'audio' | 'video' | 'file',
      source: {
        kind: 'attachment',
        attachmentId: source['attachmentId'],
        mediaType: source['mediaType'],
        ...(typeof source['digest'] === 'string' ? { digest: source['digest'] } : {}),
        ...(Number.isSafeInteger(source['byteSize']) && Number(source['byteSize']) >= 0
          ? { byteSize: Number(source['byteSize']) }
          : {})
      },
      ...(typeof item['name'] === 'string' ? { name: item['name'] } : {})
    };
  });
}

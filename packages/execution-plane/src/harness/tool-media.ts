import { toolMediaParts } from '@keeco/agent-runtime';
import type { ContentBlock } from '@keeco/harness/runtime/types';

/** Both native and plugin tool bridges retain the same owned-media contract. */
export function ownedToolMediaBlocks(value: unknown): ContentBlock[] {
  return toolMediaParts(value).map((part): ContentBlock => {
    if (part.type === 'text') return { type: 'text', text: part.text };
    if (part.type === 'native' || part.source.kind !== 'attachment')
      throw new Error('invalid_tool_media');
    if (part.source.byteSize === undefined) throw new Error('tool_media_size_required');
    return {
      type: part.type === 'image' ? 'image' : 'file',
      attachment: {
        attachmentId: part.source.attachmentId,
        name: part.name ?? 'attachment',
        mimeType: part.source.mediaType,
        byteSize: part.source.byteSize,
        ...(part.source.digest ? { digest: part.source.digest } : {})
      }
    };
  });
}

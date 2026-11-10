import type { ModelContentPart } from '@keeco/agent-protocol';
import { asRecord } from './parse.js';

/** Keeps ordered media beside text; binary material is persisted by the governed host. */
export function outputContent(parts: readonly unknown[], protocol: string): ModelContentPart[] {
  return parts.flatMap((raw): ModelContentPart[] => {
    const part = asRecord(raw);
    if (!part) return [];
    if (typeof part.text === 'string' && !part.thought) return [{ type: 'text', text: part.text }];
    const inline = asRecord(part.inlineData ?? part.inline_data);
    const mime = inline?.mimeType ?? inline?.mime_type;
    if (typeof inline?.data === 'string' && typeof mime === 'string')
      return [
        {
          type: mime.startsWith('image/')
            ? 'image'
            : mime.startsWith('audio/')
              ? 'audio'
              : mime.startsWith('video/')
                ? 'video'
                : 'file',
          source: { kind: 'inline', data: inline.data, mediaType: mime }
        }
      ];
    const image = asRecord(part.image_url);
    if (typeof image?.url === 'string') {
      const data = /^data:([^;,]+);base64,(.*)$/s.exec(image.url);
      return [
        {
          type: 'image',
          source: data
            ? { kind: 'inline', mediaType: data[1]!, data: data[2]! }
            : { kind: 'url', url: image.url, mediaType: 'image/png' }
        }
      ];
    }
    if (
      protocol === 'openai.responses' &&
      part.type === 'image_generation_call' &&
      typeof part.result === 'string'
    )
      return [
        {
          type: 'image',
          source: {
            kind: 'inline',
            data: part.result,
            mediaType: `image/${part.output_format === 'jpeg' ? 'jpeg' : part.output_format === 'webp' ? 'webp' : 'png'}`
          }
        }
      ];
    return [];
  });
}

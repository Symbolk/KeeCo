import type { ModelContentPart, ModelMediaSource } from '@keeco/agent-runtime';

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** Only the validated original model Call.input can supply this transcript. */
export function retainedLegacyMedia(transcript: readonly unknown[]): ModelContentPart[] {
  const result: ModelContentPart[] = [];
  for (const message of transcript) {
    if (!record(message) || !['assistant', 'tool'].includes(String(message.role))) continue;
    if (message.contentParts === undefined) continue;
    if (!Array.isArray(message.contentParts))
      throw Error('file_model_attachment_provenance_invalid');
    for (const part of message.contentParts) {
      if (!record(part) || !record(part.source) || part.source.kind !== 'attachment') continue;
      const source = part.source;
      if (
        !['text', 'image', 'audio', 'video', 'file'].includes(String(part.type)) ||
        (part.type === 'text' && typeof part.text !== 'string') ||
        typeof source.attachmentId !== 'string' ||
        !source.attachmentId ||
        typeof source.mediaType !== 'string' ||
        !source.mediaType ||
        (source.digest !== undefined &&
          (typeof source.digest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(source.digest))) ||
        (source.processing !== undefined &&
          source.processing !== 'plain-text-v1' &&
          source.processing !== 'document-parse-v1')
      )
        throw Error('file_model_attachment_provenance_invalid');
      const attachment: Extract<ModelMediaSource, { kind: 'attachment' }> = {
        kind: 'attachment' as const,
        attachmentId: source.attachmentId,
        mediaType: source.mediaType,
        ...(typeof source.digest === 'string' ? { digest: source.digest } : {}),
        ...(source.processing === 'plain-text-v1' || source.processing === 'document-parse-v1'
          ? { processing: source.processing }
          : {})
      };
      result.push(
        part.type === 'text'
          ? { type: 'text', text: part.text as string, source: attachment }
          : { type: part.type as 'image' | 'audio' | 'video' | 'file', source: attachment }
      );
    }
  }
  return result;
}

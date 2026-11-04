import type { ModelContentPart } from '@keeco/agent-runtime';

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** Only call with the original ledger-sealed request, never caller-supplied messages. */
export function retainedNativeMedia(messages: readonly unknown[]): ModelContentPart[] {
  const parts: ModelContentPart[] = [];
  for (const value of messages) {
    const message = record(value),
      source = record(message?.source);
    if (
      !message ||
      !(
        (message.role === 'assistant' && source?.kind === 'model') ||
        (message.role === 'tool' && source?.kind === 'tool')
      )
    )
      continue;
    if (!Array.isArray(message.content)) throw new Error('file_model_native_input_invalid');
    for (const value of message.content) {
      const block = record(value);
      if (!block || !['image', 'file'].includes(String(block.type))) continue;
      // Match the native model mapper: unloaded historical images disclose no bytes.
      if (block.type === 'image' && block.offloaded) continue;
      const attachment = record(block.attachment);
      if (
        !attachment ||
        typeof attachment.attachmentId !== 'string' ||
        !attachment.attachmentId ||
        (attachment.mimeType !== undefined && typeof attachment.mimeType !== 'string') ||
        (attachment.digest !== undefined &&
          (typeof attachment.digest !== 'string' ||
            !/^sha256:[a-f0-9]{64}$/.test(attachment.digest)))
      )
        throw new Error('file_model_attachment_provenance_invalid');
      const mediaType =
        typeof attachment.mimeType === 'string' ? attachment.mimeType : 'application/octet-stream';
      parts.push({
        type:
          block.type === 'image'
            ? 'image'
            : mediaType.startsWith('audio/')
              ? 'audio'
              : mediaType.startsWith('video/')
                ? 'video'
                : 'file',
        source: {
          kind: 'attachment',
          attachmentId: attachment.attachmentId,
          mediaType,
          ...(typeof attachment.digest === 'string' ? { digest: attachment.digest } : {})
        }
      });
    }
  }
  return parts;
}

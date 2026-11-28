import { createHash } from 'node:crypto';
import type { DocumentAttachments } from '@keeco/document';
import type { OfficeHost } from '@keeco/plugins/documents';
import type { RunRecord } from '@keeco/agent-runtime';
import { decodeUtf8Bytes } from '@keeco/contracts/utf8';
import { z } from 'zod';

const textTarget = z.strictObject({
  offset: z.number().int().nonnegative().default(0),
  maxCharacters: z.number().int().min(1).max(65_536).default(24_000)
});

export function createSessionAttachmentReader(
  attachments: DocumentAttachments,
  office: Pick<OfficeHost, 'understandAttachment' | 'renderAttachmentPages'>
) {
  return async (
    run: RunRecord,
    input: {
      attachmentId: string;
      digest: string;
      mode: 'structure' | 'pages';
      target?: Record<string, unknown>;
      fromPage?: number;
      count?: number;
    },
    signal?: AbortSignal
  ): Promise<Record<string, unknown>> => {
    const principal = run.input.principal;
    if (!principal || principal.subject.kind !== 'user')
      throw new Error('attachment_user_required');
    const actor = { tenantId: principal.tenantId, userId: principal.subject.id };
    const original = await attachments.read(actor, input.attachmentId);
    signal?.throwIfAborted();
    const digest = `sha256:${createHash('sha256').update(original.content).digest('hex')}`;
    if (digest !== input.digest) throw new Error('attachment_version_changed');
    if (input.mode === 'structure') {
      const mime = original.mediaType.split(';')[0]!.trim().toLowerCase();
      if (mime.startsWith('text/') || mime === 'application/json') {
        const { offset, maxCharacters } = textTarget.parse(input.target ?? {});
        const text = decodeUtf8Bytes(original.content);
        if (offset > text.length) throw new Error('attachment_text_offset_out_of_range');
        const end = Math.min(text.length, offset + maxCharacters);
        return {
          attachmentId: input.attachmentId,
          name: original.name,
          contentDigest: digest,
          format: 'text',
          text: text.slice(offset, end),
          offset,
          totalCharacters: text.length,
          coverage: offset === 0 && end === text.length ? 'complete' : 'partial',
          ...(end < text.length ? { nextOffset: end } : {})
        };
      }
      const result = await office.understandAttachment(
        actor,
        input.attachmentId,
        input.target,
        signal
      );
      if (result.contentDigest !== input.digest) throw new Error('attachment_version_changed');
      return { ...result };
    }
    const visual = await office.renderAttachmentPages(
      actor,
      input.attachmentId,
      {
        ...(input.fromPage !== undefined ? { fromPage: input.fromPage } : {}),
        ...(input.count !== undefined ? { count: input.count } : {})
      },
      signal
    );
    if (visual.contentDigest !== input.digest) throw new Error('attachment_version_changed');
    return {
      ...visual,
      modelContentParts: visual.pages.map((page) => ({
        type: 'image',
        name: page.name,
        source: {
          kind: 'attachment',
          attachmentId: page.attachmentId,
          mediaType: page.mimeType,
          digest: page.digest,
          byteSize: page.byteSize
        }
      }))
    };
  };
}

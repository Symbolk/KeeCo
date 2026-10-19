import { createHash } from 'node:crypto';
import type { DocumentAttachments } from '@keeco/document';
import type { OfficeHost } from '@keeco/plugins/builtin/office';
import type { RunRecord } from '@keeco/agent-runtime';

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

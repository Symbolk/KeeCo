import {
  createSessionAttachmentReader,
  type SqliteApplicationInvocation
} from '@keeco/execution-plane';
import type { DocumentAttachments } from '@keeco/document';
import type { OfficeHost } from '@keeco/plugins/builtin/office';
import type { SessionRuntimeHost } from '@keeco/plugins/builtin/sessions';
import type { FileAdmission } from '@keeco/plugins/builtin/files';
/** Actual Session native consumer; dispatch identity remains the original tool identity. */
export function createLocalFileSessionAttachmentReader(options: {
  invocation(): SqliteApplicationInvocation | undefined;
  admission(): FileAdmission | undefined;
  attachments: DocumentAttachments;
  documentAccess: import('@keeco/document').DocumentConsumerGuard;
  office: Pick<OfficeHost, 'understandAttachment' | 'renderAttachmentPages'>;
}): NonNullable<SessionRuntimeHost['attachments']> {
  const read = createSessionAttachmentReader(options.attachments, options.office);
  return async (run, input, signal, dispatch) => {
    const native = dispatch?.native,
      invocation = options.invocation(),
      admission = options.admission();
    if (
      !native ||
      native.callId !== `tool:${dispatch?.callId}` ||
      native.runId !== run.id ||
      !invocation ||
      !admission
    )
      throw new Error('application_native_dispatch_required');
    const args = input as unknown as Record<string, unknown>;
    const access = await invocation.invocation(run, 'session.attachment.read', args, native);
    const actor = { tenantId: run.tenantId, userId: run.input.principal!.subject.id };
    return admission(access.invocation, actor, 'session.attachment.read', args, () =>
      options.documentAccess(
        actor,
        'read',
        async () => {
          signal?.throwIfAborted();
          await invocation.invocation(run, 'session.attachment.read', args, native);
        },
        () => read(run, input, signal)
      )
    );
  };
}

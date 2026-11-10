import { assertDocumentResources } from '@keeco/document';
import type { ArtifactMetaStore, ArtifactService } from '@keeco/artifacts';
import { DocumentAttachmentOwner } from './document-attachment-owner.js';

/** Node byte representation over the shared attachment authority. */
export class DocumentHostAttachments extends DocumentAttachmentOwner<Buffer> {
  constructor(
    service: ArtifactService,
    meta: ArtifactMetaStore,
    options?:
      | 'retire-on-interruption'
      | {
          recoveryPolicy?: 'retire-on-interruption';
          namespace: string;
          personalSource: 'personal-file-v1';
        }
  ) {
    super(
      service,
      meta,
      (bytes) => Buffer.from(bytes),
      (bytes) => assertDocumentResources(bytes, '附件传输'),
      typeof options === 'object' ? options.namespace : 'document-host',
      typeof options === 'object' ? options.recoveryPolicy : options,
      typeof options === 'object' ? options.personalSource : undefined
    );
  }
}

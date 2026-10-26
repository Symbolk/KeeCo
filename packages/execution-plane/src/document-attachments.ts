import type { ArtifactMetaStore, ArtifactService } from '@keeco/artifacts';
import { DocumentAttachmentOwner } from './document-attachment-owner.js';

/** Node byte representation over the shared attachment authority. */
export class DocumentHostAttachments extends DocumentAttachmentOwner<Buffer> {
  constructor(service: ArtifactService, meta: ArtifactMetaStore) {
    super(service, meta, (bytes) => Buffer.from(bytes));
  }
}

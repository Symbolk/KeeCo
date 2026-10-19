import { ArtifactError, type ArtifactMetaStore, type ArtifactService } from '@keeco/artifacts';
import { isEntityId } from '@keeco/ids';
import {
  DocumentError,
  documentDigest,
  MAX_DOCUMENT_BYTES,
  validActor,
  validId,
  type DocumentActor,
  type DocumentAttachment,
  type DocumentAttachments
} from '@keeco/document';

/**
 * Document Host attachments adapter (P14 batch 2), ported from the legacy Go
 * `document/integration/orchestration/attachments.go`. The legacy port bridges
 * to the agent attachment service; this profile has no agent-attachment plane
 * yet (P14 batch 4), so the adapter runs on the P13 artifact plane instead:
 * caller-named attachment IDs map to owner-scoped idempotency keys, which
 * keeps Publish replay-safe per (tenant, owner, id). Reads stay owner-scoped
 * like the legacy GetOwned.
 */
export class DocumentHostAttachments implements DocumentAttachments {
  constructor(
    private readonly service: ArtifactService,
    private readonly meta: ArtifactMetaStore
  ) {}

  private key(actor: DocumentActor, id: string): string {
    return `document-host:${actor.userId}:${id}`;
  }

  /** Historical public aliases stay readable; new receipts expose the byte owner's UUID. */
  private async ownedRecord(actor: DocumentActor, id: string) {
    const alias = await this.meta.findByIdempotencyKey(actor.tenantId, this.key(actor, id));
    const record = alias ?? (isEntityId(id) ? await this.meta.get(actor.tenantId, id) : null);
    return record?.createdBy === actor.userId ? record : null;
  }
  private async importKey(actor: DocumentActor, artifactId: string): Promise<string> {
    const key = await this.meta.readPublicationKey(actor.tenantId, artifactId);
    const prefix = `document-host:${actor.userId}:`;
    return key?.startsWith(prefix) ? key.slice(prefix.length) : artifactId;
  }

  /** Catalog verification uses persisted byte facts without loading the entire attachment. */
  async metadata(actor: DocumentActor, id: string) {
    if (!validActor(actor) || !validId(id))
      throw new DocumentError('document_invalid', 'Invalid attachment');
    const record = await this.ownedRecord(actor, id);
    if (
      !record ||
      record.createdBy !== actor.userId ||
      record.status !== 'available' ||
      !record.digest
    ) {
      throw new DocumentError('document_not_found', 'Attachment not found');
    }
    return {
      id,
      artifactId: record.id,
      importKey: await this.importKey(actor, record.id),
      name: record.name,
      mediaType: record.mediaType,
      sizeBytes: record.sizeBytes,
      digest: `sha256:${record.digest.replace(/^sha256:/, '')}`
    };
  }

  async read(actor: DocumentActor, id: string): Promise<DocumentAttachment> {
    if (!validActor(actor) || !validId(id)) {
      throw new DocumentError('document_invalid', 'document: invalid request');
    }
    const record = await this.ownedRecord(actor, id);
    if (record === null || record.createdBy !== actor.userId || record.status === 'deleted') {
      throw new DocumentError('document_not_found', 'document: not found');
    }
    let content: Buffer;
    try {
      const { stream } = await this.service.open(actor.tenantId, record.id);
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of stream) {
        total += chunk.length;
        if (total > MAX_DOCUMENT_BYTES) {
          throw new DocumentError('document_invalid', 'document: invalid request');
        }
        chunks.push(Buffer.from(chunk));
      }
      content = Buffer.concat(chunks);
    } catch (error) {
      if (error instanceof DocumentError) throw error;
      if (error instanceof ArtifactError && error.code === 'artifact_not_found') {
        throw new DocumentError('document_not_found', 'document: not found');
      }
      if (error instanceof ArtifactError && error.code === 'artifact_gone') {
        throw new DocumentError('document_not_found', 'document: not found');
      }
      throw error;
    }
    return {
      id,
      artifactId: record.id,
      importKey: await this.importKey(actor, record.id),
      name: record.name,
      mediaType: record.mediaType,
      content
    };
  }

  async publish(actor: DocumentActor, attachment: DocumentAttachment): Promise<DocumentAttachment> {
    if (
      !validActor(actor) ||
      !validId(attachment.id) ||
      attachment.name === '' ||
      attachment.mediaType === '' ||
      attachment.content.length === 0 ||
      attachment.content.length > MAX_DOCUMENT_BYTES
    ) {
      throw new DocumentError('document_invalid', 'document: invalid request');
    }
    actor = { ...actor };
    attachment = { ...attachment, content: Buffer.from(attachment.content) };
    const digest = `sha256:${documentDigest(attachment.content)}`;
    try {
      const { record } = await this.service.put({
        tenantId: actor.tenantId,
        name: attachment.name,
        mediaType: attachment.mediaType,
        content: (async function* () {
          yield new Uint8Array(attachment.content);
        })(),
        createdBy: actor.userId,
        idempotencyKey: this.key(actor, attachment.id),
        expectedDigest: digest
      });
      // The artifact service can replay a key without consuming the new stream.
      // An attachment ID denotes immutable bytes and metadata, so a different
      // publication cannot report success with the earlier artifact's content.
      if (
        record.createdBy !== actor.userId ||
        record.digest !== digest ||
        record.sizeBytes !== attachment.content.length ||
        record.name !== attachment.name.trim() ||
        record.mediaType !== attachment.mediaType.trim()
      )
        throw new DocumentError(
          'document_idempotency_conflict',
          'Attachment identity already has different content or metadata'
        );
      return {
        id: attachment.id,
        artifactId: record.id,
        name: record.name,
        mediaType: record.mediaType,
        content: Buffer.alloc(0)
      };
    } catch (error) {
      if (error instanceof ArtifactError && error.code === 'artifact_invalid') {
        throw new DocumentError('document_invalid', 'document: invalid request');
      }
      throw error;
    }
  }
}

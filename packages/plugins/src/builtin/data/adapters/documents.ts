import type { DocumentStore, DocumentActor } from '@keeco/document';
import type { DataResourceOwner } from '../ports.js';
import type { DataInvocation } from '../contracts.js';
/** Original owner keeps bytes and revisions; data owns only rebuildable representations. */
export function documentResources(
  documents: DocumentStore,
  resolve: (inv: DataInvocation) => Promise<DocumentActor>
): DataResourceOwner {
  const resources: DataResourceOwner = {
    async authorizeRead(inv, source) {
      if (source.readMode === 'observed') throw new Error('data_source_unsupported');
      // The publication owns the retained content; the original document owner
      // still verifies access and the exact historical version and digest.
      await resources.read(inv, { ...source, readMode: 'immutable' });
    },
    async validateRead(inv, source) {
      await resources.read(inv, source);
    },
    async read(inv, source) {
      inv.signal.throwIfAborted();
      if (
        source.resource.kind !== 'keeco' ||
        source.resource.owner !== 'document' ||
        source.readMode === 'observed'
      )
        throw new Error('data_source_unsupported');
      if (!/^[1-9]\d*$/.test(source.revision) || !Number.isSafeInteger(Number(source.revision)))
        throw new Error('data_source_version_invalid');
      const actor = await resolve(inv);
      if (source.readMode === 'conditional') {
        const latest = await documents.readDocument(actor, source.resource.entityId, 0);
        if (String(latest.version) !== source.revision) throw new Error('data_source_changed');
      }
      const doc = await documents.readDocument(
        actor,
        source.resource.entityId,
        Number(source.revision)
      );
      if (
        `sha256:${doc.digest.replace(/^sha256:/, '')}` !== source.digest ||
        String(doc.version) !== source.revision
      )
        throw new Error('data_source_changed');
      // A conditional version can change while its historical bytes are read.
      if (source.readMode === 'conditional') {
        const latest = await documents.readDocument(actor, source.resource.entityId, 0);
        if (
          String(latest.version) !== source.revision ||
          `sha256:${latest.digest.replace(/^sha256:/, '')}` !== source.digest
        )
          throw new Error('data_source_changed');
      }
      const current = await resolve(inv);
      if (current.tenantId !== actor.tenantId || current.userId !== actor.userId)
        throw new Error('data_authorization_changed');
      inv.signal.throwIfAborted();
      return new TextDecoder('utf-8', { fatal: true }).decode(doc.content);
    }
  };
  return resources;
}

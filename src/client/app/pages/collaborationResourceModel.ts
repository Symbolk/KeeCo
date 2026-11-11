import type { CollaborationResource } from '@keeco/shared/api/types/collaborationResources';
import type { CollaborationReferenceItem } from './collaborationSideItems';
import type { CollaborationArtifact } from './collaborationArtifactView';

export function resourceReference(resource: CollaborationResource): CollaborationReferenceItem {
  const source = resource.source;
  return {
    id: resource.id,
    resourceId: resource.id,
    kind:
      resource.kind === 'artifact' || source.kind === 'document' || resource.derivedFromId
        ? 'generated'
        : 'upload',
    title: resource.title,
    fileName: source.name,
    summary: resource.summary,
    folderPath: resource.folderPath,
    tags: resource.tags,
    updatedAt: resource.updatedAt,
    runId: resource.runId,
    mediaType: source.mediaType,
    sizeBytes: source.sizeBytes,
    ...(source.kind === 'document'
      ? {
          officeDocumentId: source.id,
          officeDocumentVersion: source.version,
          officeDocumentDigest: source.digest
        }
      : {
          attachment: {
            id: source.id,
            name: source.name,
            mediaType: source.mediaType ?? 'application/octet-stream',
            sizeBytes: source.sizeBytes ?? 0,
            contentDigest: source.digest,
            extractedCharacters: 0,
            truncated: false,
            status: 'ready',
            createdAt: resource.createdAt
          }
        })
  };
}
export function resourceArtifact(
  resource: CollaborationResource,
  names: Record<string, string> = {}
): CollaborationArtifact {
  const member = (id: string) => ({ id, name: names[id] ?? '会话成员', type: 'human' as const });
  return {
    id: resource.id,
    title: resource.title,
    fileName: resource.source.name,
    summary: resource.summary,
    type: resource.type,
    status: resource.status,
    version: resource.source.version,
    versionLabel: `v${resource.source.version}`,
    updatedAt: resource.updatedAt,
    createdAt: resource.createdAt,
    location: resource.folderPath,
    source: resourceReference(resource),
    members: [...new Set([resource.createdBy, resource.updatedBy])].map(member),
    owner: member(resource.sourceOwnerId),
    createdBy: member(resource.createdBy),
    updatedBy: member(resource.updatedBy),
    versions: [
      {
        version: resource.source.version,
        label: `v${resource.source.version}`,
        current: true,
        createdAt: resource.updatedAt
      }
    ],
    activities: [],
    relatedArtifactIds: resource.derivedFromId ? [resource.derivedFromId] : [],
    favorite: false
  };
}

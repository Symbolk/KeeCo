import { contentVisible, type ReadingPosition, type SessionResources } from '@keeco/session';

/** Authorized artifact locators for later turns, independent of the bounded
 * tool-history excerpt. Metadata comes from the resource owner; it is neither
 * a new tool result nor permission to access that resource. */
export async function readSessionArtifactContext(input: {
  resources: Pick<SessionResources, 'list' | 'describe'>;
  scope: { tenantId: string };
  actor: { type: 'human'; id: string };
  sessionId: string;
  position: ReadingPosition;
  beforeInputSeq: number;
  maxCharacters?: number;
}): Promise<string | null> {
  const links = await input.resources.list(input.scope, input.actor, input.sessionId, {
    relation: 'artifact_delivery',
    activeOnly: true
  });
  if (!Array.isArray(links)) throw new Error('Session artifact context is no longer authorized');
  const seen = new Set<string>();
  const references: Record<string, unknown>[] = [];
  let omittedReferenceCount = 0;
  const budget = input.maxCharacters ?? 12_000;
  for (const link of [...links].sort((a, b) => b.linkedAt.localeCompare(a.linkedAt))) {
    if (
      link.unlinkedAt !== null ||
      link.relation !== 'artifact_delivery' ||
      (link.sourceInputSeq !== undefined && link.sourceInputSeq >= input.beforeInputSeq) ||
      !contentVisible(
        { ...input.position, audience: 'members' },
        link.audience,
        link.sourceInputSeq ?? null
      ) ||
      seen.has(link.resourceId)
    )
      continue;
    seen.add(link.resourceId);
    const version = await input.resources.describe(
      input.scope,
      input.actor,
      input.sessionId,
      link.resourceId,
      link.versionRef
    );
    if (!version) continue;
    const reference = {
      resourceId: link.resourceId,
      versionRef: link.versionRef,
      digest: version.digest,
      ...(version.name ? { name: version.name } : {}),
      ...(version.documentId ? { documentId: version.documentId } : {})
    };
    if (
      JSON.stringify({
        artifactReferences: [...references, reference],
        omittedReferenceCount: links.length
      }).length > budget
    ) {
      omittedReferenceCount += 1;
      continue;
    }
    references.push(reference);
  }
  return references.length || omittedReferenceCount
    ? JSON.stringify({ artifactReferences: references, omittedReferenceCount })
    : null;
}

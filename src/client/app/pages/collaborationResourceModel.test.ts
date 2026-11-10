import { describe, expect, it } from 'vitest';
import { resourceArtifact, resourceReference } from './collaborationResourceModel';

import { savedResource } from './collaborationResourceTestFixture';
describe('persisted collaboration resource projection', () => {
  it('uses business status and exact content version independently of metadata revision', () => {
    const artifact = resourceArtifact(savedResource, { owner: '作者', reviewer: '评审人' });
    expect(artifact.status).toBe('reviewing');
    expect(artifact.version).toBe(3);
    expect(artifact.source.officeDocumentDigest).toBe(savedResource.source.digest);
    expect(artifact.updatedBy?.name).toBe('评审人');
    expect(artifact.location).toBe('交付/演示');
  });
  it('reuses the same immutable content as material without fabricating a new document', () => {
    const source = resourceReference({
      ...savedResource,
      kind: 'material',
      derivedFromId: 'original'
    });
    expect(source.kind).toBe('generated');
    expect(source.fileName).toBe('deck.pptx');
    expect(source.officeDocumentId).toBe('doc-1');
    expect(source.tags).toEqual(['交付']);
    expect(source.attachment).toBeUndefined();
  });
});

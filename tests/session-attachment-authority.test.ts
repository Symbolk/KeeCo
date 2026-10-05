import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { ArtifactService, InMemoryArtifactMetaStore, InMemoryBlobStore } from '@keeco/artifacts';
import { DocumentHostAttachments, PgSessionResourceAuthority } from '@keeco/execution-plane';

describe('Session attachment canonical resource identity', () => {
  it('resolves an owner-scoped public alias to the byte-store identity before pinning resources', async () => {
    const meta = new InMemoryArtifactMetaStore();
    const artifacts = new ArtifactService(meta, new InMemoryBlobStore());
    const attachments = new DocumentHostAttachments(artifacts, meta);
    const actor = { tenantId: 'tenant', userId: 'alice' };
    const content = Buffer.from('uploaded source');
    await attachments.publish(actor, {
      id: 'atch-source',
      name: 'source.txt',
      mediaType: 'text/plain',
      content
    });
    const read = await attachments.read(actor, 'atch-source');
    expect(read.id).toBe('atch-source');
    expect(read.artifactId).toBeTruthy();
    expect(read.artifactId).not.toBe(read.id);
    const authority = new PgSessionResourceAuthority(
      {
        query: () => {
          throw new Error('Artifact reads must not query document revisions');
        }
      } as unknown as Pool,
      artifacts
    );
    const input = {
      tenantId: actor.tenantId,
      actor: { type: 'human' as const, id: actor.userId },
      resourceId: `artifact:${read.artifactId}`,
      versionRef: `sha256:${createHash('sha256').update(content).digest('hex')}`
    };
    expect(await authority.describe(input)).toMatchObject({
      name: 'source.txt',
      digest: input.versionRef
    });
    expect(Buffer.from(await authority.read(input))).toEqual(content);
    expect(await authority.describe({ ...input, resourceId: 'artifact:atch-source' })).toBeNull();
    expect(await authority.describe({ ...input, actor: { type: 'human', id: 'bob' } })).toBeNull();
    await expect(
      attachments.read({ ...actor, userId: 'bob' }, 'atch-source')
    ).rejects.toMatchObject({ code: 'document_not_found' });
    expect(await authority.describe({ ...input, versionRef: 'sha256:incorrect' })).toBeNull();
  });
});

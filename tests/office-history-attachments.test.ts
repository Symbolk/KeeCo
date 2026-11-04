import { describe, expect, it, vi } from 'vitest';
import {
  officeEvidenceAuthorizer,
  officeReceipt,
  DocumentHostAttachments
} from '@keeco/execution-plane';
import { ArtifactService, InMemoryArtifactMetaStore, InMemoryBlobStore } from '@keeco/artifacts';
import { InMemoryDocumentStore } from '@keeco/document';
import {
  ComputeHost,
  OfficeService,
  officeAttachmentsFromDocumentHost
} from '@keeco/plugins/builtin/office';
import { evidenceFixture } from './fixtures/session-evidence.js';

async function fixture(operation: 'open' | 'export') {
  const f = await evidenceFixture();
  const attachment = {
    id: 'attachment',
    artifactId: 'canonical-artifact',
    name: 'document.docx',
    mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    sizeBytes: 100,
    digest: `sha256:${'b'.repeat(64)}`
  };
  const result = {
    documentId: 'document',
    version: 2,
    digest: 'a'.repeat(64),
    format: 'docx',
    ...(operation === 'export'
      ? {
          attachmentId: attachment.id,
          name: attachment.name,
          mediaType: attachment.mediaType,
          sizeBytes: attachment.sizeBytes,
          contentDigest: attachment.digest
        }
      : { metadata: { text: 'original imported body' } })
  };
  const evidence = {
    ...f.evidence,
    arguments: JSON.stringify({
      operation,
      arguments: operation === 'open' ? { attachmentId: 'attachment' } : { documentId: 'document' }
    }),
    content: JSON.stringify({ outcome: 'succeeded', result: { isError: false, value: result } })
  };
  const revision = {
    actor: { tenantId: 'tenant', userId: 'owner' },
    documentId: 'document',
    version: 2,
    digest: 'a'.repeat(64),
    format: 'docx' as const,
    recordedAt: new Date(0)
  };
  const documents = { readRevisionMetadata: vi.fn(async () => revision) };
  const metadata = vi.fn(async () => ({ ...attachment }));
  const scopes = vi.fn(async () => []);
  const authorize = officeEvidenceAuthorizer(
    null,
    documents,
    scopes,
    undefined,
    undefined,
    metadata
  );
  return { ...f, evidence, result, documents, revision, attachment, metadata, scopes, authorize };
}

describe('Office import/export historical attachment authority', () => {
  it.each(['open', 'export'] as const)(
    'reads the original %s revision and attachment metadata',
    async (operation) => {
      const f = await fixture(operation);
      expect(officeReceipt(f.evidence)?.result).toEqual(f.result);
      expect(await f.authorize(f.run, [f.evidence])).toEqual([true]);
      expect(f.metadata).toHaveBeenCalledWith(
        { tenantId: 'tenant', userId: 'owner' },
        'attachment'
      );
    }
  );

  it.each(['open', 'export'] as const)(
    'refuses %s when the attachment owner port is absent',
    async (operation) => {
      const f = await fixture(operation);
      const authorize = officeEvidenceAuthorizer(null, f.documents, f.scopes);
      await expect(authorize(f.run, [f.evidence])).rejects.toThrow(
        'office_history_attachment_unavailable'
      );
    }
  );

  it.each(['open', 'export'] as const)(
    'propagates %s attachment read denial',
    async (operation) => {
      const f = await fixture(operation);
      f.metadata.mockRejectedValue(new Error('files_read_revoked'));
      await expect(f.authorize(f.run, [f.evidence])).rejects.toThrow('files_read_revoked');
    }
  );

  it.each(['name', 'mediaType', 'sizeBytes', 'digest', 'id'] as const)(
    'refuses changed export %s',
    async (field) => {
      const f = await fixture('export');
      Object.assign(f.attachment, { [field]: field === 'sizeBytes' ? 101 : 'changed' });
      await expect(f.authorize(f.run, [f.evidence])).rejects.toThrow(
        'office_history_attachment_changed'
      );
    }
  );

  it.each(['open', 'export'] as const)(
    'refuses %s source rebinding during document lookup',
    async (operation) => {
      const f = await fixture(operation);
      f.documents.readRevisionMetadata.mockImplementation(async () => {
        f.attachment.artifactId = 'another-artifact';
        return f.revision;
      });
      await expect(f.authorize(f.run, [f.evidence])).rejects.toThrow(
        'office_history_attachment_changed'
      );
    }
  );

  it('checks current Office permission after the attachment tail awaits', async () => {
    const f = await fixture('export');
    f.metadata
      .mockImplementationOnce(async () => ({ ...f.attachment }))
      .mockImplementation(async () => {
        f.scopes.mockRejectedValue(new Error('office_read_revoked'));
        return { ...f.attachment };
      });
    await expect(f.authorize(f.run, [f.evidence])).rejects.toThrow('office_read_revoked');
  });

  it.each(['open', 'export'] as const)(
    'refuses a different %s document format',
    async (operation) => {
      const f = await fixture(operation);
      Object.assign(f.revision, { format: 'text' });
      expect(await f.authorize(f.run, [f.evidence])).toEqual([false]);
    }
  );

  it('rejects malformed import/export receipt references', async () => {
    const f = await fixture('export');
    for (const patch of [
      { attachmentId: '' },
      { name: '' },
      { sizeBytes: -1 },
      { contentDigest: 'not-a-digest' }
    ])
      expect(
        officeReceipt({
          ...f.evidence,
          content: JSON.stringify({ outcome: 'succeeded', result: { ...f.result, ...patch } })
        })
      ).toBeNull();
    const opened = await fixture('open');
    expect(
      officeReceipt({
        ...opened.evidence,
        arguments: JSON.stringify({ operation: 'open', arguments: {} })
      })
    ).toBeNull();
  });
});

it.each(['example.ts', 'example.py'])(
  'reads the actual native %s export through the publication bridge',
  async (name) => {
    const f = await evidenceFixture();
    const actor = { tenantId: 'tenant', userId: 'owner' };
    const meta = new InMemoryArtifactMetaStore();
    const files = new DocumentHostAttachments(
      new ArtifactService(meta, new InMemoryBlobStore()),
      meta
    );
    const documents = new InMemoryDocumentStore();
    const compute = new ComputeHost();
    const service = new OfficeService({
      store: documents,
      attachments: officeAttachmentsFromDocumentHost(files),
      compute: (job, signal) => compute.run(job, signal),
      installationAuthorizer: { authorize: async () => true }
    });
    try {
      const uploaded = await files.publish(actor, {
        id: 'source-publication',
        name,
        mediaType: 'text/plain',
        content: Buffer.from('value = 1\n')
      });
      const opened = (await service.invoke(
        actor,
        'open',
        JSON.stringify({ attachmentId: uploaded.id }),
        'open-source'
      )) as { documentId: string; version: number; digest: string; format: string };
      expect(opened.format).toBe('code');
      const args = { documentId: opened.documentId, targetVersion: opened.version };
      const exported = (await service.invoke(
        actor,
        'export',
        JSON.stringify(args),
        'export-source'
      )) as { attachmentId: string; mediaType: string };
      expect(exported.mediaType).toBe('text/plain');
      expect((await files.metadata(actor, exported.attachmentId)).mediaType).toBe(
        'application/octet-stream'
      );
      const authorize = officeEvidenceAuthorizer(
        null,
        documents,
        async () => [],
        undefined,
        undefined,
        files.metadata.bind(files)
      );
      const evidence = {
        ...f.evidence,
        arguments: JSON.stringify({ operation: 'export', arguments: args }),
        content: JSON.stringify({ outcome: 'succeeded', result: exported })
      };
      expect(await authorize(f.run, [evidence])).toEqual([true]);
      await expect(
        authorize(f.run, [
          {
            ...evidence,
            content: JSON.stringify({
              outcome: 'succeeded',
              result: { ...exported, mediaType: 'text/html' }
            })
          }
        ])
      ).rejects.toThrow('office_history_attachment_changed');
      const wrongMedia = officeEvidenceAuthorizer(
        null,
        documents,
        async () => [],
        undefined,
        undefined,
        async (owner, id) => ({ ...(await files.metadata(owner, id)), mediaType: 'image/png' })
      );
      await expect(wrongMedia(f.run, [evidence])).rejects.toThrow(
        'office_history_attachment_changed'
      );
    } finally {
      await service.close();
    }
  }
);

import { afterEach, expect, it } from 'vitest';
import { InMemoryDocumentStore } from '@keeco/document';
import { ComputeHost, OfficeService } from '@keeco/office';

const actor = { tenantId: 'isolated-tenant', userId: 'isolated-writer' };
const hosts: ComputeHost[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.dispose()));
});
type Revision = { documentId: string; version: number; digest: string };
function fixture() {
  const store = new InMemoryDocumentStore(),
    host = new ComputeHost();
  hosts.push(host);
  const service = new OfficeService({
    store,
    attachments: {
      read: async () => {
        throw new Error('unexpected attachment read');
      },
      publish: async () => {
        throw new Error('unexpected attachment publish');
      }
    },
    compute: (job, signal) => host.run(job, signal),
    installationAuthorizer: { authorize: async () => true }
  });
  const invoke = (operation: string, args: object, key: string) =>
    service.invoke(actor, operation, JSON.stringify(args), key) as Promise<Revision>;
  return { store, invoke, service };
}

it.each(['text', 'markdown', 'code'] as const)(
  'refuses an explicit stale %s baseline even when the requested text still matches',
  async (format) => {
    const { store, invoke, service } = fixture();
    const title =
      format === 'code' ? 'source.js' : format === 'markdown' ? 'source.md' : 'source.txt';
    const created = await invoke('create', { title, format }, 'create');
    const initialized = await invoke(
      'transact',
      {
        documentId: created.documentId,
        baseVersion: created.version,
        baseDigest: created.digest,
        commands: [
          {
            type: 'patchSourceRange',
            startCharacter: 0,
            endCharacter: 1,
            expectedText: '\n',
            replacement: 'A\nB\n'
          }
        ]
      },
      'initialize'
    );
    const concurrent = await invoke(
      'transact',
      {
        documentId: created.documentId,
        baseVersion: initialized.version,
        baseDigest: initialized.digest,
        commands: [
          { type: 'replaceSourceText', find: 'B', replacement: 'B\nC', expectedMatches: 1 }
        ]
      },
      'concurrent'
    );
    for (const [key, command] of [
      [
        'range',
        {
          type: 'patchSourceRange',
          startCharacter: 0,
          endCharacter: 1,
          expectedText: 'A',
          replacement: 'X'
        }
      ],
      ['replace', { type: 'replaceSourceText', find: 'A', replacement: 'X', expectedMatches: 1 }]
    ] as const) {
      await expect(
        invoke(
          'transact',
          {
            documentId: created.documentId,
            baseVersion: initialized.version,
            baseDigest: initialized.digest,
            commands: [command]
          },
          `stale-${key}`
        )
      ).rejects.toMatchObject({ code: 'version_conflict' });
      const current = await store.readDocument(actor, created.documentId, 0);
      expect(current.version).toBe(concurrent.version);
      expect(Buffer.from(current.content).toString()).toBe('A\nB\nC\n');
    }
    await expect(
      service.invokeWithContext(
        {
          actor,
          installationId: 'isolated',
          callId: 'selected',
          turnId: 'attempt',
          source: 'model',
          reviews: [
            {
              documentId: created.documentId,
              version: concurrent.version,
              digest: concurrent.digest,
              format,
              startCharacter: 0,
              endCharacter: 1
            }
          ]
        },
        'transact',
        JSON.stringify({
          documentId: created.documentId,
          baseVersion: initialized.version,
          baseDigest: initialized.digest,
          commands: [
            {
              type: 'patchSourceRange',
              startCharacter: 0,
              endCharacter: 1,
              expectedText: 'A',
              replacement: 'X'
            }
          ]
        }),
        'selected-stale'
      )
    ).rejects.toMatchObject({ code: 'version_conflict' });
    expect((await store.readDocument(actor, created.documentId, 0)).version).toBe(
      concurrent.version
    );
  }
);

it('retains source text preconditions when no version baseline was supplied', async () => {
  const { invoke } = fixture();
  const created = await invoke('create', { title: 'source.txt', format: 'text' }, 'create');
  const edited = await invoke(
    'transact',
    {
      documentId: created.documentId,
      commands: [
        {
          type: 'patchSourceRange',
          startCharacter: 0,
          endCharacter: 1,
          expectedText: '\n',
          replacement: 'content\n'
        }
      ]
    },
    'edit'
  );
  expect(edited.version).toBe(2);
});

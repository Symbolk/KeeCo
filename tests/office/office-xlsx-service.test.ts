import { afterAll, describe, expect, test, vi } from 'vitest';
import { InMemoryDocumentStore, type DocumentActor } from '@keeco/document';
import { ComputeHost, OfficeService, type OfficeServiceOptions } from '@keeco/office';

const actor: DocumentActor = { tenantId: 'tenant', userId: 'spreadsheet-writer' };
const hosts: ComputeHost[] = [];
afterAll(async () => Promise.all(hosts.splice(0).map((host) => host.dispose())));

function setup(
  onHumanVersionCommitted?: OfficeServiceOptions['onHumanVersionCommitted']
): OfficeService {
  const host = new ComputeHost();
  hosts.push(host);
  return new OfficeService({
    ...(onHumanVersionCommitted ? { onHumanVersionCommitted } : {}),
    store: new InMemoryDocumentStore(),
    attachments: {
      async read() {
        throw new Error('No attachment was supplied');
      },
      async publish(_actor, id, name) {
        return { id, name };
      }
    },
    compute: (job, signal) => host.run(job, signal),
    installationAuthorizer: { authorize: async () => true }
  });
}

interface WorkbookReceipt {
  operationId: string;
  documentId: string;
  version: number;
  digest: string;
  format: string;
  metadata: {
    kind: string;
    editable?: boolean;
    sheets: Array<{
      sheetId: string;
      editable?: boolean;
      cells: Array<{ cell: string; value: string }>;
    }>;
  };
}

describe('XLSX through the Document-backed Office service', () => {
  test('creates, saves, and reads a targeted cell from a durable revision', async () => {
    const onCommit = vi.fn(async () => {});
    const office = setup(onCommit);
    const created = (await office.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'xlsx', title: '真实表格' }),
      'xlsx-create'
    )) as WorkbookReceipt;
    expect(created).toMatchObject({ version: 1, format: 'xlsx' });
    expect(onCommit).not.toHaveBeenCalled();
    const before = (await office.invoke(
      actor,
      'inspect',
      JSON.stringify({ documentId: created.documentId, target: { sheetId: 's1', cell: 'A1' } }),
      ''
    )) as WorkbookReceipt;
    expect(before.metadata).toMatchObject({
      kind: 'xlsx',
      editable: true,
      sheets: [{ sheetId: 's1', editable: true, cells: [{ cell: 'A1', value: '真实表格' }] }]
    });
    const saved = (await office.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: before.version,
        baseDigest: before.digest,
        commands: [{ type: 'setTableCell', sheetId: 's1', cell: 'B2', number: 42 }]
      }),
      'xlsx-cell-edit'
    )) as WorkbookReceipt;
    expect(saved.version).toBe(2);
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        documentId: created.documentId,
        previousVersion: 1,
        version: 2,
        digest: saved.digest,
        actor,
        receiptRef: expect.stringContaining(`document-revision:${created.documentId}@v2:`)
      })
    );
    const reopened = (await office.invoke(
      actor,
      'inspect',
      JSON.stringify({ documentId: created.documentId, target: { sheetId: 's1', cell: 'B2' } }),
      ''
    )) as WorkbookReceipt;
    expect(reopened).toMatchObject({ version: 2, digest: saved.digest });
    expect(reopened.metadata.sheets[0]?.cells).toEqual([
      expect.objectContaining({ cell: 'B2', value: '42' })
    ]);
    expect(onCommit).toHaveBeenCalledTimes(1);
    onCommit.mockRejectedValueOnce(new Error('delivery interrupted'));
    const undone = await office.invoke(
      actor,
      'undo',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: saved.version,
        baseDigest: saved.digest,
        operationId: saved.operationId
      }),
      'xlsx-undo'
    );
    expect(undone).toMatchObject({ version: 3 });
    expect(onCommit).toHaveBeenCalledTimes(2);
  });

  test('rejects a write outside a sealed cell selection and leaves the version unchanged', async () => {
    const onCommit = vi.fn(async () => {});
    const office = setup(onCommit);
    const created = (await office.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'xlsx', title: '选区授权' }),
      'xlsx-scope-create'
    )) as WorkbookReceipt;
    const context = {
      actor,
      installationId: 'collaboration:test',
      callId: 'scope-write',
      turnId: 'attempt-1',
      source: 'model' as const,
      reviews: [
        {
          documentId: created.documentId,
          version: created.version,
          digest: created.digest,
          format: 'xlsx',
          sheetId: 's1',
          cell: 'B2'
        }
      ]
    };
    await expect(
      office.invokeWithContext(
        context,
        'transact',
        JSON.stringify({
          documentId: created.documentId,
          commands: [{ type: 'setTableCell', sheetId: 's1', cell: 'A1', value: 'outside' }]
        }),
        'xlsx-outside'
      )
    ).rejects.toMatchObject({ code: 'review_scope_denied' });
    const unchanged = (await office.invoke(
      actor,
      'inspect',
      JSON.stringify({ documentId: created.documentId }),
      ''
    )) as WorkbookReceipt;
    expect(unchanged.version).toBe(1);
    const saved = (await office.invokeWithContext(
      { ...context, callId: 'scope-write-allowed' },
      'transact',
      JSON.stringify({
        documentId: created.documentId,
        commands: [{ type: 'setTableCell', sheetId: 's1', cell: 'B2', value: 'inside' }]
      }),
      'xlsx-inside'
    )) as WorkbookReceipt;
    expect(saved.version).toBe(2);
    expect(onCommit).not.toHaveBeenCalled();
  });
});

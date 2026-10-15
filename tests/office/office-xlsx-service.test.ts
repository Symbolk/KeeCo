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
      charts?: Array<{
        anchor: string;
        chartType: string;
        title: string;
        categories: { range: string; values: string[] } | null;
        series: Array<{ name: string; range: string; values: string[] }>;
      }>;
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
          baseVersion: created.version,
          baseDigest: created.digest,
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
        baseVersion: created.version,
        baseDigest: created.digest,
        commands: [{ type: 'setTableCell', sheetId: 's1', cell: 'B2', value: 'inside' }]
      }),
      'xlsx-inside'
    )) as WorkbookReceipt;
    expect(saved.version).toBe(2);
    expect(onCommit).not.toHaveBeenCalled();
  });

  test('styles cells and ranges through transact and keeps them in the durable revision', async () => {
    const onCommit = vi.fn(async () => {});
    const office = setup(onCommit);
    const created = (await office.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'xlsx', title: '样式传递' }),
      'xlsx-style-create'
    )) as WorkbookReceipt;
    const base = (await office.invoke(
      actor,
      'inspect',
      JSON.stringify({ documentId: created.documentId }),
      ''
    )) as WorkbookReceipt;
    const capabilities = (await office.invoke(actor, 'capabilities', '{}', '')) as {
      formatCapabilities: Array<{ format: string; commands?: string[] }>;
    };
    const xlsxCommands = capabilities.formatCapabilities.find(
      (item) => item.format === 'xlsx'
    )?.commands;
    expect(xlsxCommands).toEqual(expect.arrayContaining(['setCellStyle', 'setRangeStyle']));

    const saved = (await office.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: base.version,
        baseDigest: base.digest,
        commands: [
          {
            type: 'setRangeValues',
            sheetId: 's1',
            range: 'A1:B2',
            values: [
              ['项目', '金额'],
              ['甲', 1250]
            ]
          },
          {
            type: 'setRangeStyle',
            sheetId: 's1',
            range: 'A1:B1',
            style: { bold: true, fillColor: '#DDEBF7', align: 'center', border: 'thin' }
          },
          {
            type: 'setCellStyle',
            sheetId: 's1',
            cell: 'B2',
            style: { numberFormat: '¥#,##0.00' }
          }
        ]
      }),
      'xlsx-style-transact'
    )) as WorkbookReceipt;
    expect(saved.version).toBe(2);
    const cells = saved.metadata.sheets[0]!.cells as Array<{
      cell: string;
      value: string;
      format?: Record<string, unknown>;
    }>;
    expect(cells.find((item) => item.cell === 'A1')).toMatchObject({
      value: '项目',
      format: { bold: true, fillColor: '#DDEBF7', align: 'center', border: 'thin' }
    });
    expect(cells.find((item) => item.cell === 'B2')).toMatchObject({
      value: '1250',
      format: { numberFormat: '¥#,##0.00' }
    });

    // Reopened from the durable revision, not an in-process cache: the style
    // survives exactly as the transact receipt reported it.
    const reopened = (await office.invoke(
      actor,
      'inspect',
      JSON.stringify({ documentId: created.documentId, target: { sheetId: 's1', cell: 'B2' } }),
      ''
    )) as WorkbookReceipt;
    expect(reopened).toMatchObject({ version: 2, digest: saved.digest });
    expect(reopened.metadata.sheets[0]?.cells).toEqual([
      expect.objectContaining({
        cell: 'B2',
        value: '1250',
        format: expect.objectContaining({ numberFormat: '¥#,##0.00' })
      })
    ]);
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ documentId: created.documentId, version: 2 })
    );
  });

  test('sorts a range through transact with header kept and rows intact', async () => {
    const onCommit = vi.fn(async () => {});
    const office = setup(onCommit);
    const created = (await office.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'xlsx', title: '排序传递' }),
      'xlsx-sort-create'
    )) as WorkbookReceipt;
    const base = (await office.invoke(
      actor,
      'inspect',
      JSON.stringify({ documentId: created.documentId }),
      ''
    )) as WorkbookReceipt;
    const capabilities = (await office.invoke(actor, 'capabilities', '{}', '')) as {
      formatCapabilities: Array<{ format: string; commands?: string[] }>;
    };
    const xlsxCommands = capabilities.formatCapabilities.find(
      (item) => item.format === 'xlsx'
    )?.commands;
    expect(xlsxCommands).toEqual(expect.arrayContaining(['sortRange']));

    const saved = (await office.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: base.version,
        baseDigest: base.digest,
        commands: [
          {
            type: 'setRangeValues',
            sheetId: 's1',
            range: 'A1:B3',
            values: [
              ['名字', '数量'],
              ['乙', 3],
              ['甲', 1]
            ]
          },
          {
            type: 'sortRange',
            sheetId: 's1',
            range: 'A1:B3',
            sortColumn: 2,
            header: true
          }
        ]
      }),
      'xlsx-sort-transact'
    )) as WorkbookReceipt;
    expect(saved.version).toBe(2);
    const cells = saved.metadata.sheets[0]!.cells as Array<{
      cell: string;
      value: string;
    }>;
    expect(cells.find((item) => item.cell === 'A1')).toMatchObject({ value: '名字' });
    expect(cells.find((item) => item.cell === 'A2')).toMatchObject({ value: '甲' });
    expect(cells.find((item) => item.cell === 'B2')).toMatchObject({ value: '1' });
    expect(cells.find((item) => item.cell === 'A3')).toMatchObject({ value: '乙' });
    expect(cells.find((item) => item.cell === 'B3')).toMatchObject({ value: '3' });

    // The durable revision keeps the sorted order, matching the receipt.
    const reopened = (await office.invoke(
      actor,
      'inspect',
      JSON.stringify({ documentId: created.documentId, target: { sheetId: 's1', cell: 'A3' } }),
      ''
    )) as WorkbookReceipt;
    expect(reopened).toMatchObject({ version: 2, digest: saved.digest });
    expect(reopened.metadata.sheets[0]?.cells).toEqual([
      expect.objectContaining({ cell: 'A3', value: '乙' })
    ]);
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ documentId: created.documentId, version: 2 })
    );
  });

  test('filters values through transact, hides rows only, and clears back to all rows', async () => {
    const onCommit = vi.fn(async () => {});
    const office = setup(onCommit);
    const created = (await office.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'xlsx', title: '筛选传递' }),
      'xlsx-filter-create'
    )) as WorkbookReceipt;
    const base = (await office.invoke(
      actor,
      'inspect',
      JSON.stringify({ documentId: created.documentId }),
      ''
    )) as WorkbookReceipt;
    const capabilities = (await office.invoke(actor, 'capabilities', '{}', '')) as {
      formatCapabilities: Array<{ format: string; commands?: string[] }>;
    };
    const xlsxCommands = capabilities.formatCapabilities.find(
      (item) => item.format === 'xlsx'
    )?.commands;
    expect(xlsxCommands).toEqual(expect.arrayContaining(['filterRange']));

    const saved = (await office.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: base.version,
        baseDigest: base.digest,
        commands: [
          {
            type: 'setRangeValues',
            sheetId: 's1',
            range: 'A1:B3',
            values: [
              ['名字', '数量'],
              ['乙', 3],
              ['甲', 1]
            ]
          },
          {
            type: 'filterRange',
            sheetId: 's1',
            range: 'A1:B3',
            column: 1,
            values: ['甲']
          }
        ]
      }),
      'xlsx-filter-transact'
    )) as WorkbookReceipt;
    expect(saved.version).toBe(2);
    // Hidden rows keep their values: the filter reports state, it never writes.
    expect(saved.metadata.sheets[0]).toMatchObject({
      hiddenRows: [2],
      filter: { range: 'A1:B3', column: 1, values: ['甲'] }
    });
    const cells = saved.metadata.sheets[0]!.cells as Array<{ cell: string; value: string }>;
    expect(cells.find((item) => item.cell === 'A2')).toMatchObject({ value: '乙' });
    expect(cells.find((item) => item.cell === 'B2')).toMatchObject({ value: '3' });

    // Clearing the filter restores every row in the durable revision.
    const cleared = (await office.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: saved.version,
        baseDigest: saved.digest,
        commands: [{ type: 'filterRange', sheetId: 's1', range: 'A1:B3', values: null }]
      }),
      'xlsx-filter-clear'
    )) as WorkbookReceipt;
    expect(cleared.version).toBe(3);
    expect(cleared.metadata.sheets[0]).toMatchObject({ hiddenRows: [], filter: null });
    const reopened = (await office.invoke(
      actor,
      'inspect',
      JSON.stringify({ documentId: created.documentId, target: { sheetId: 's1', cell: 'A2' } }),
      ''
    )) as WorkbookReceipt;
    expect(reopened).toMatchObject({ version: 3, digest: cleared.digest });
    expect(reopened.metadata.sheets[0]?.hiddenRows).toEqual([]);
    expect(onCommit).toHaveBeenCalledTimes(2);
    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({ documentId: created.documentId, version: 3 })
    );
  });

  test('inserts a native chart through transact, refreshes its caches on later writes, and reopens durably', async () => {
    const onCommit = vi.fn(async () => {});
    const office = setup(onCommit);
    const created = (await office.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'xlsx', title: '库存图表' }),
      'xlsx-chart-create'
    )) as WorkbookReceipt;
    const base = (await office.invoke(
      actor,
      'inspect',
      JSON.stringify({ documentId: created.documentId }),
      ''
    )) as WorkbookReceipt;
    const capabilities = (await office.invoke(actor, 'capabilities', '{}', '')) as {
      formatCapabilities: Array<{ format: string; commands?: string[] }>;
    };
    const xlsxCommands = capabilities.formatCapabilities.find(
      (item) => item.format === 'xlsx'
    )?.commands;
    expect(xlsxCommands).toEqual(expect.arrayContaining(['insertChart']));

    const saved = (await office.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: base.version,
        baseDigest: base.digest,
        commands: [
          {
            type: 'setRangeValues',
            sheetId: 's1',
            range: 'A1:B3',
            values: [
              ['名字', '数量'],
              ['乙', 3],
              ['甲', 1]
            ]
          },
          {
            type: 'insertChart',
            sheetId: 's1',
            anchor: 'D2',
            chartType: 'bar',
            title: '库存',
            categories: 'A2:A3',
            series: [{ range: 'B2:B3', name: '数量' }]
          }
        ]
      }),
      'xlsx-chart-transact'
    )) as WorkbookReceipt;
    expect(saved.version).toBe(2);
    expect(saved.metadata.sheets[0]!.charts).toEqual([
      {
        anchor: 'D2',
        chartType: 'bar',
        title: '库存',
        categories: { range: 'A2:A3', values: ['乙', '甲'] },
        series: [{ name: '数量', range: 'B2:B3', values: ['3', '1'] }]
      }
    ]);

    // A later write refreshes the cached chart values in the same revision.
    const refreshed = (await office.invoke(
      actor,
      'transact',
      JSON.stringify({
        documentId: created.documentId,
        baseVersion: saved.version,
        baseDigest: saved.digest,
        commands: [{ type: 'setTableCell', sheetId: 's1', cell: 'B2', number: 10 }]
      }),
      'xlsx-chart-refresh'
    )) as WorkbookReceipt;
    expect(refreshed.version).toBe(3);
    expect(refreshed.metadata.sheets[0]!.charts![0]!.series[0]!.values).toEqual(['10', '1']);

    const reopened = (await office.invoke(
      actor,
      'inspect',
      JSON.stringify({ documentId: created.documentId }),
      ''
    )) as WorkbookReceipt;
    expect(reopened).toMatchObject({ version: 3, digest: refreshed.digest });
    expect(reopened.metadata.sheets[0]?.charts?.[0]).toMatchObject({
      anchor: 'D2',
      chartType: 'bar',
      series: [{ name: '数量', range: 'B2:B3', values: ['10', '1'] }]
    });
    expect(onCommit).toHaveBeenCalledTimes(2);
  });
});

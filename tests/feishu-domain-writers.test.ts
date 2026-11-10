import { describe, expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import { EgressService, type ConnectorExec, type ProviderDefinition } from '@keeco/connections';
import { createFeishuDomainWriter } from '../packages/plugins/src/builtin/connectors/feishu/domain-writers.js';
import { feishuProviderDefinition } from '../packages/plugins/src/builtin/connectors/feishu/provider.js';

const selected = { spreadsheetToken: 'sheet-token', sheetId: 'sheet1', range: 'B2:C3' };
const sheetInput = {
  ...selected,
  values: [
    ['One', 1],
    ['Two', 2]
  ]
};
const taskId = 'e297ddff-06ca-4166-b917-4ce57cd3a7a0';
const binding = {
  identity: 'user' as const,
  dataClasses: ['personal-write'] as const,
  authorizeSheetRange: async () => ({ ...selected, rowCount: 30, columnCount: 20 })
};
const writer = () => createFeishuDomainWriter(binding);
const sheetResponse = (overrides = {}) =>
  Response.json({
    code: 0,
    data: {
      spreadsheetToken: selected.spreadsheetToken,
      updatedRange: 'sheet1!B2:C3',
      updatedRows: 2,
      updatedColumns: 2,
      updatedCells: 4,
      revision: 7,
      ...overrides
    }
  });
function fixture(respond: (request: Request) => Response | Promise<Response>) {
  const requests: Request[] = [];
  const controller = new AbortController();
  const exec: ConnectorExec = {
    signal: controller.signal,
    authority: {
      runId: 'isolated-run',
      callId: 'isolated-call',
      operationVersion: '1.0.0',
      idempotencyKey: 'ledger-only'
    },
    markEffectStarted() {
      throw new Error('The gateway must mark at its final send fence');
    },
    fetch: Object.assign(
      async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        requests.push(request);
        return respond(request);
      },
      { boundOrigins: ['https://open.feishu.cn'] }
    )
  };
  return { exec, requests, controller };
}

describe('Feishu limited domain write-back protocols', () => {
  it('updates only explicit task fields on the original task with exact update_fields', async () => {
    const changes = {
      summary: 'Revised',
      description: '',
      start: { timestamp: '1793606400000', is_all_day: false },
      due: { timestamp: '1793610000000', is_all_day: false }
    };
    const f = fixture(() =>
      Response.json({
        code: 0,
        data: { task: { guid: taskId, ...changes, secret: 'not returned' } }
      })
    );
    await expect(
      writer().invoke('update-task-fields', { taskId, changes }, f.exec)
    ).resolves.toEqual({
      taskId,
      outcome: 'updated',
      updatedFields: ['summary', 'description', 'start', 'due']
    });
    const request = f.requests[0]!;
    expect(request.method).toBe('PATCH');
    expect(new URL(request.url).pathname).toBe(`/open-apis/task/v2/tasks/${taskId}`);
    expect(await request.json()).toEqual({
      task: changes,
      update_fields: ['summary', 'description', 'start', 'due']
    });
    expect(request.headers.has('authorization')).toBe(false);
    expect(request.url).not.toContain('idempotency');
  });

  it('rejects task widening, empty patches, invalid resources and implicit clears before send', async () => {
    const f = fixture(() => {
      throw new Error('unexpected');
    });
    for (const changes of [
      {},
      { summary: '' },
      { description: null },
      { completed_at: '0' },
      { members: [] },
      { origin: {} },
      { start: {} },
      { due: { timestamp: '1', is_all_day: false, extra: true } },
      { summary: 'x', update_fields: ['description'] }
    ]) {
      await expect(
        writer().invoke('update-task-fields', { taskId, changes }, f.exec)
      ).rejects.toMatchObject({ code: 'feishu_invalid_input' });
    }
    await expect(
      writer().invoke(
        'update-task-fields',
        { taskId: '../other', changes: { summary: 'x' } },
        f.exec
      )
    ).rejects.toMatchObject({ code: 'feishu_invalid_input' });
    expect(f.requests).toHaveLength(0);
  });

  it('writes the exact existing sheet rectangle using host evidence and literal scalar values', async () => {
    const f = fixture(() => sheetResponse());
    const calls: unknown[] = [];
    const adapter = createFeishuDomainWriter({
      ...binding,
      identity: 'app',
      dataClasses: ['enterprise-write'],
      authorizeSheetRange: async (resource, signal) => {
        calls.push(resource);
        expect(signal).toBe(f.controller.signal);
        return { ...resource, rowCount: 3, columnCount: 3 };
      }
    });
    await expect(adapter.invoke('write-sheet-range', sheetInput, f.exec)).resolves.toEqual({
      ...selected,
      outcome: 'updated',
      updatedCells: 4,
      revision: 7
    });
    expect(calls).toEqual([selected]);
    const request = f.requests[0]!;
    expect(request.method).toBe('PUT');
    expect(new URL(request.url).pathname).toBe(
      '/open-apis/sheets/v2/spreadsheets/sheet-token/values'
    );
    expect(await request.json()).toEqual({
      valueRange: { range: 'sheet1!B2:C3', values: sheetInput.values }
    });
    expect(request.headers.has('authorization')).toBe(false);
  });

  it('rejects nonrectangles, dimension mismatch, rich cells and frontend evidence before host authorization', async () => {
    const f = fixture(() => {
      throw new Error('unexpected');
    });
    let authorized = 0;
    const adapter = createFeishuDomainWriter({
      ...binding,
      authorizeSheetRange: async () => {
        authorized++;
        return { ...selected, rowCount: 3, columnCount: 3 };
      }
    });
    const invalid = [
      { ...sheetInput, range: 'B:C' },
      { ...sheetInput, range: 'sheet2!B2:C3' },
      { ...sheetInput, range: 'C3:B2' },
      { ...sheetInput, range: 'B0:C1' },
      { ...sheetInput, values: [[1, 2]] },
      { ...sheetInput, values: [[1, 2], [3]] },
      {
        ...sheetInput,
        values: [
          [{}, 2],
          [3, 4]
        ]
      },
      {
        ...sheetInput,
        values: [
          [true, 2],
          [3, 4]
        ]
      },
      {
        ...sheetInput,
        values: [
          [null, 2],
          [3, 4]
        ]
      },
      {
        ...sheetInput,
        values: [
          [Infinity, 2],
          [3, 4]
        ]
      },
      { ...sheetInput, rowCount: 1000 },
      { ...sheetInput, append: true },
      {
        ...sheetInput,
        values: [
          ['=IMPORTXML("https://example.org")', 2],
          [3, 4]
        ]
      }
    ];
    for (const input of invalid)
      await expect(adapter.invoke('write-sheet-range', input, f.exec)).rejects.toMatchObject({
        code: 'feishu_invalid_input'
      });
    expect(authorized).toBe(0);
    expect(f.requests).toHaveLength(0);
  });

  it('refuses missing, cross-resource, cross-range and out-of-grid host evidence with zero writes', async () => {
    const f = fixture(() => {
      throw new Error('unexpected');
    });
    for (const evidence of [
      null,
      { ...selected, rowCount: 2, columnCount: 3 },
      { ...selected, rowCount: 3, columnCount: 2 },
      { ...selected, spreadsheetToken: 'other', rowCount: 3, columnCount: 3 },
      { ...selected, sheetId: 'other', rowCount: 3, columnCount: 3 },
      { ...selected, range: 'A1:B2', rowCount: 3, columnCount: 3 }
    ]) {
      const adapter = createFeishuDomainWriter({
        ...binding,
        authorizeSheetRange: async () => evidence
      });
      await expect(adapter.invoke('write-sheet-range', sheetInput, f.exec)).rejects.toMatchObject({
        code: 'feishu_write_range_denied'
      });
    }
    expect(f.requests).toHaveLength(0);
  });

  it('requires trusted source binding and declares only explicit write scopes with unknown external effects', () => {
    for (const options of [
      {},
      { ...binding, identity: 'bot' },
      { ...binding, dataClasses: [] },
      { ...binding, dataClasses: ['personal-read'] },
      { ...binding, authorizeSheetRange: undefined }
    ]) {
      expect(() => createFeishuDomainWriter(options as never)).toThrow();
    }
    for (const operation of writer().operations) {
      expect(operation.effect).toBe('external-unknown');
      expect(operation.dataClasses).toEqual(['personal-write', 'external-write']);
      for (const scope of operation.requiredScopes)
        expect(feishuProviderDefinition().scopes[scope]?.dataClasses).toContain('external-write');
    }
    expect(writer().operations.map((op) => op.requiredScopes)).toEqual([
      ['task:task:writeonly'],
      ['sheets:spreadsheet']
    ]);
  });

  it('does not retry or expose remote errors, mismatched receipts or transport secrets', async () => {
    for (const respond of [
      () => Response.json({ code: 999, msg: 'REMOTE_SECRET' }),
      () => new Response('REMOTE_SECRET', { status: 403 }),
      () => sheetResponse({ spreadsheetToken: 'other' }),
      () => sheetResponse({ updatedRange: 'sheet1!A1:B2' }),
      () => sheetResponse({ updatedCells: 3 }),
      () => {
        throw new Error('REMOTE_SECRET');
      }
    ]) {
      const f = fixture(respond);
      const error = await writer()
        .invoke('write-sheet-range', sheetInput, f.exec)
        .catch((e: unknown) => e);
      expect(error).toMatchObject({ code: 'feishu_write_unconfirmed' });
      expect(String(error)).not.toContain('REMOTE_SECRET');
      expect(f.requests).toHaveLength(1);
    }
  });

  it('does not acknowledge a different task from the response', async () => {
    const f = fixture(() => Response.json({ code: 0, data: { task: { guid: 'other' } } }));
    await expect(
      writer().invoke('update-task-fields', { taskId, changes: { summary: 'x' } }, f.exec)
    ).rejects.toMatchObject({ code: 'feishu_write_unconfirmed' });
  });

  it('bounds total response bytes and cancels the stream instead of returning partial success', async () => {
    let cancelled = false;
    const f = fixture(
      () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              controller.enqueue(new Uint8Array(1024 * 1024));
            },
            cancel() {
              cancelled = true;
            }
          })
        )
    );
    await expect(writer().invoke('write-sheet-range', sheetInput, f.exec)).rejects.toMatchObject({
      code: 'feishu_write_unconfirmed'
    });
    expect(cancelled).toBe(true);
    expect(f.requests).toHaveLength(1);
  });

  it('checks cancellation after host authorization and before any send', async () => {
    const f = fixture(() => {
      throw new Error('unexpected');
    });
    const adapter = createFeishuDomainWriter({
      ...binding,
      authorizeSheetRange: async () => {
        f.controller.abort();
        return { ...selected, rowCount: 3, columnCount: 3 };
      }
    });
    await expect(adapter.invoke('write-sheet-range', sheetInput, f.exec)).rejects.toMatchObject({
      name: 'AbortError'
    });
    expect(f.requests).toHaveLength(0);
  });

  it('cancels a pending response stream without reporting success or retrying', async () => {
    let reading!: () => void;
    const started = new Promise<void>((resolve) => {
      reading = resolve;
    });
    let cancelled = false;
    const f = fixture(
      () =>
        new Response(
          new ReadableStream({
            pull() {
              reading();
            },
            cancel() {
              cancelled = true;
            }
          })
        )
    );
    const invocation = writer().invoke('write-sheet-range', sheetInput, f.exec);
    await started;
    f.controller.abort();
    await expect(invocation).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancelled).toBe(true);
    expect(f.requests).toHaveLength(1);
  });

  it.each([false, true])(
    'uses the original final gateway authority/effect boundary (revoked=%s)',
    async (revoked) => {
      const ctx = new Context();
      const trace: string[] = [];
      let prepared = false;
      const definition = writer();
      const operation = definition.operations.find((item) => item.id === 'write-sheet-range')!;
      const provider: ProviderDefinition = {
        ...feishuProviderDefinition(),
        transport: {
          async prepare() {
            prepared = true;
            trace.push('prepared');
            return {
              async send() {
                trace.push('sent');
                return sheetResponse();
              }
            };
          }
        }
      };
      const service = new EgressService(ctx);
      const gateway = service.bind({
        tenantId: 'isolated-tenant',
        connectionId: 'isolated-grant',
        provider,
        operation,
        call: { runId: 'isolated-run', callId: 'isolated-call' },
        obligations: [{ kind: 'egress-check', dataClasses: ['personal-write', 'external-write'] }],
        credential: {
          read: async () => {
            trace.push('authorized');
            if (prepared && revoked) throw new Error('private revocation detail');
            return { token: 'isolated-credential' };
          }
        },
        markEffectStarted: () => {
          trace.push('effect');
        }
      });
      try {
        const f = fixture(() => {
          throw new Error('must use gateway');
        });
        const invocation = definition.invoke('write-sheet-range', sheetInput, {
          ...f.exec,
          fetch: gateway
        });
        if (revoked) {
          await expect(invocation).rejects.toThrow();
          expect(trace).not.toContain('effect');
          expect(trace).not.toContain('sent');
        } else {
          await expect(invocation).resolves.toMatchObject({ outcome: 'updated' });
          expect(trace.slice(-3)).toEqual(['authorized', 'effect', 'sent']);
          expect(trace.filter((item) => item === 'effect')).toHaveLength(1);
        }
      } finally {
        gateway.close?.();
        await ctx.fiber.dispose();
      }
    }
  );

  it('preserves required gateway audit failure when response audit also aborts the invocation', async () => {
    const ctx = new Context();
    const f = fixture(() => {
      throw new Error('must use gateway');
    });
    let sends = 0;
    const definition = writer();
    const operation = definition.operations.find((item) => item.id === 'write-sheet-range')!;
    const service = new EgressService(ctx, {
      auditRequired: true,
      auditSink: (entry) => {
        if (entry.outcome === 'response') {
          f.controller.abort();
          throw new Error('private audit sink failure');
        }
      }
    });
    const gateway = service.bind({
      tenantId: 'isolated-tenant',
      connectionId: 'isolated-grant',
      operation,
      provider: {
        ...feishuProviderDefinition(),
        transport: {
          async prepare() {
            return {
              async send() {
                sends++;
                return sheetResponse();
              }
            };
          }
        }
      },
      call: { runId: 'isolated-run', callId: 'isolated-call' },
      obligations: [{ kind: 'egress-check', dataClasses: ['personal-write', 'external-write'] }],
      credential: { read: async () => ({ token: 'isolated-credential' }) }
    });
    try {
      const result = await definition
        .invoke('write-sheet-range', sheetInput, { ...f.exec, fetch: gateway })
        .catch((error: unknown) => error);
      expect(result).toMatchObject({ code: 'egress_audit_failed' });
      expect(String(result)).not.toContain('private audit sink failure');
      expect(sends).toBe(1);
    } finally {
      gateway.close?.();
      await ctx.fiber.dispose();
    }
  });

  it.each(['update-task-fields', 'write-sheet-range'])(
    'never replays %s after HTTP 401 even with a real gateway refresh coordinator',
    async (operationId) => {
      const ctx = new Context();
      let sends = 0,
        refreshes = 0,
        effects = 0;
      const definition = writer();
      const operation = definition.operations.find((item) => item.id === operationId)!;
      const service = new EgressService(ctx, {
        refresh: {
          async refresh() {
            refreshes++;
            return { token: 'rotated-fixture-token' };
          }
        }
      });
      const provider: ProviderDefinition = {
        ...feishuProviderDefinition(),
        transport: {
          async prepare() {
            return {
              async send() {
                sends++;
                return Response.json({ code: 999, msg: 'private remote details' }, { status: 401 });
              }
            };
          }
        }
      };
      const gateway = service.bind({
        tenantId: 'isolated-tenant',
        connectionId: 'isolated-grant',
        provider,
        operation,
        call: { runId: 'isolated-run', callId: 'isolated-call' },
        obligations: [{ kind: 'egress-check', dataClasses: ['personal-write', 'external-write'] }],
        credential: { read: async () => ({ token: 'original-fixture-token' }) },
        markEffectStarted: () => {
          effects++;
        }
      });
      try {
        const f = fixture(() => {
          throw new Error('must use gateway');
        });
        const result = await definition
          .invoke(
            operationId,
            operationId === 'write-sheet-range'
              ? sheetInput
              : { taskId, changes: { summary: 'Revised' } },
            { ...f.exec, fetch: gateway }
          )
          .catch((error: unknown) => error);
        expect(sends).toBe(1);
        expect(effects).toBe(1);
        expect(refreshes).toBe(0);
        expect(result).toMatchObject({ code: 'feishu_write_unconfirmed' });
        expect(String(result)).not.toContain('private remote details');
      } finally {
        gateway.close?.();
        await ctx.fiber.dispose();
      }
    }
  );
});

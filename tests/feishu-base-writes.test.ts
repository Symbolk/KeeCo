import { describe, expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import { EgressService, type ConnectorExec } from '@keeco/connections';
import {
  createFeishuBaseWriter,
  type FeishuBaseWriteBinding,
  type FeishuBaseWriteEvidence
} from '../packages/plugins/src/modules/connectors/feishu/base-writes.js';
import { feishuProviderDefinition } from '../packages/plugins/src/modules/connectors/feishu/provider.js';

const resource = { appToken: 'app-selected', tableId: 'tbl-selected', recordId: 'rec-selected' };
const input = { ...resource, fields: { fldText: 'hello', fldNumber: 2, fldCheck: false } };
const evidence: FeishuBaseWriteEvidence = {
  ...resource,
  fields: [
    { field_id: 'fldText', field_name: '文本', type: 1 },
    { field_id: 'fldNumber', field_name: '数字', type: 2 },
    { field_id: 'fldCheck', field_name: '复选框', type: 7 }
  ],
  writableFieldIds: ['fldText', 'fldNumber', 'fldCheck']
};
const receipt = (
  fields: unknown = { 文本: 'hello', 数字: 2, 复选框: false },
  recordId = resource.recordId
) => Response.json({ code: 0, data: { record: { record_id: recordId, fields } } });
function fixture(
  options: {
    authorize?: FeishuBaseWriteBinding['withAuthorizedFields'];
    respond?: (request: Request) => Response | Promise<Response>;
  } = {}
) {
  const requests: Request[] = [];
  const controller = new AbortController();
  let locked = false;
  const definition = createFeishuBaseWriter({
    identity: 'user',
    dataClasses: ['personal-write'],
    withAuthorizedFields:
      options.authorize ??
      (async (selection, signal, write) => {
        expect(selection).toEqual(input);
        expect(signal.aborted).toBe(false);
        locked = true;
        try {
          await write(evidence);
        } finally {
          locked = false;
        }
      })
  });
  const exec: ConnectorExec = {
    signal: controller.signal,
    authority: {
      runId: 'isolated-run',
      callId: 'isolated-call',
      operationVersion: '1.0.0',
      idempotencyKey: 'ledger-only'
    },
    markEffectStarted() {
      throw new Error('gateway must mark effect');
    },
    fetch: Object.assign(
      async (url: string | URL | Request, init?: RequestInit) => {
        const request = new Request(url, init);
        requests.push(request);
        return options.respond?.(request) ?? receipt();
      },
      { boundOrigins: ['https://open.feishu.cn'] }
    )
  };
  return { definition, exec, requests, controller, locked: () => locked };
}

describe('Feishu existing Base field write-back', () => {
  it('maps authorized field ids to real names and returns only selected scalar fields', async () => {
    const f = fixture({
      respond: () => receipt({ 文本: 'hello', 数字: 2, 复选框: false, secret: 'not selected' })
    });
    await expect(f.definition.invoke('update-record-fields', input, f.exec)).resolves.toEqual({
      ...resource,
      outcome: 'updated',
      fields: input.fields
    });
    expect(f.requests).toHaveLength(1);
    const request = f.requests[0]!;
    expect(request.method).toBe('PUT');
    expect(request.url).toBe(
      'https://open.feishu.cn/open-apis/bitable/v1/apps/app-selected/tables/tbl-selected/records/rec-selected'
    );
    expect(await request.json()).toEqual({ fields: { 文本: 'hello', 数字: 2, 复选框: false } });
    expect(request.headers.has('authorization')).toBe(false);
    expect(f.definition.operations[0]).toMatchObject({
      requiredScopes: ['base:record:update'],
      effect: 'external-unknown',
      dataClasses: ['personal-write', 'external-write']
    });
  });

  it('preserves authoritative field names with leading and trailing whitespace exactly', async () => {
    const fieldName = '  文本 \t';
    const fields = { [fieldName]: 'hello', 数字: 2, 复选框: false };
    const f = fixture({
      authorize: async (_selection, _signal, write) => {
        await write({
          ...evidence,
          fields: evidence.fields.map((field) =>
            field.field_id === 'fldText' ? { ...field, field_name: fieldName } : field
          )
        });
      },
      respond: () => receipt(fields)
    });
    await expect(f.definition.invoke('update-record-fields', input, f.exec)).resolves.toMatchObject(
      { outcome: 'updated', fields: input.fields }
    );
    expect(await f.requests[0]!.json()).toEqual({ fields });
  });

  it('keeps host serialization through response consumption', async () => {
    const f = fixture({
      respond: () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              expect(f.locked()).toBe(true);
              controller.enqueue(
                new TextEncoder().encode(
                  JSON.stringify({
                    code: 0,
                    data: {
                      record: {
                        record_id: resource.recordId,
                        fields: { 文本: 'hello', 数字: 2, 复选框: false }
                      }
                    }
                  })
                )
              );
              controller.close();
            }
          })
        )
    });
    await f.definition.invoke('update-record-fields', input, f.exec);
    expect(f.locked()).toBe(false);
  });

  it('captures values before asynchronous authorization and freezes the host selection', async () => {
    const mutable = structuredClone(input);
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const f = fixture({
      authorize: async (selection, _signal, write) => {
        expect(Object.isFrozen(selection)).toBe(true);
        expect(Object.isFrozen(selection.fields)).toBe(true);
        entered();
        await wait;
        await write(evidence);
      }
    });
    const work = f.definition.invoke('update-record-fields', mutable, f.exec);
    await started;
    mutable.fields.fldText = 'changed';
    mutable.tableId = 'other';
    release();
    await expect(work).resolves.toMatchObject({ tableId: resource.tableId, fields: input.fields });
    expect((await f.requests[0]!.json()).fields.文本).toBe('hello');
  });

  it('rejects invalid input, null, complex cells and metadata supplied by the caller before authorization', async () => {
    let authorized = 0;
    const f = fixture({
      authorize: async () => {
        authorized++;
      }
    });
    for (const value of [
      { ...input, appToken: '../else' },
      { ...input, fields: {} },
      { ...input, fields: { fldText: null } },
      { ...input, fields: { fldText: ['select'] } },
      { ...input, fields: { fldText: { text: 'rich' } } },
      { ...input, fields: { fldNumber: Infinity } },
      { ...input, is_synced: false },
      { ...input, fieldTypes: { fldText: 1 } }
    ])
      await expect(
        f.definition.invoke('update-record-fields', value, f.exec)
      ).rejects.toMatchObject({ code: 'feishu_invalid_input' });
    expect(authorized).toBe(0);
    expect(f.requests).toEqual([]);
  });

  it('requires exact resource, all selected field rights and an unambiguous complete catalog', async () => {
    for (const candidate of [
      null,
      { ...evidence, tableId: 'other' },
      { ...evidence, recordId: 'other' },
      { ...evidence, writableFieldIds: ['fldText'] },
      { ...evidence, fields: evidence.fields.slice(1) },
      {
        ...evidence,
        fields: [...evidence.fields, { field_id: 'other', field_name: '文本', type: 1 }]
      },
      {
        ...evidence,
        fields: [...evidence.fields, { field_id: 'fldText', field_name: 'another', type: 1 }]
      }
    ]) {
      const f = fixture({
        authorize: async (_selection, _signal, write) => {
          await write(candidate);
        }
      });
      await expect(
        f.definition.invoke('update-record-fields', input, f.exec)
      ).rejects.toMatchObject({ code: 'feishu_write_fields_denied' });
      expect(f.requests).toEqual([]);
    }
  });

  it.each([3, 4, 5, 11, 17, 20, 999])(
    'rejects unsupported field type %i without implicit creation',
    async (type) => {
      const f = fixture({
        authorize: async (_selection, _signal, write) => {
          await write({
            ...evidence,
            fields: evidence.fields.map((field) =>
              field.field_id === 'fldText' ? { ...field, type } : field
            )
          });
        }
      });
      await expect(
        f.definition.invoke('update-record-fields', input, f.exec)
      ).rejects.toMatchObject({ code: 'feishu_write_fields_denied' });
      expect(f.requests).toEqual([]);
    }
  );

  it('rejects scalar types that do not match the actual field types', async () => {
    for (const fields of [
      { ...input.fields, fldText: 1 },
      { ...input.fields, fldNumber: '2' },
      { ...input.fields, fldCheck: 0 }
    ]) {
      const f = fixture({
        authorize: async (_selection, _signal, write) => {
          await write(evidence);
        }
      });
      await expect(
        f.definition.invoke('update-record-fields', { ...resource, fields }, f.exec)
      ).rejects.toMatchObject({ code: 'feishu_write_fields_denied' });
      expect(f.requests).toEqual([]);
    }
  });

  it('does not fabricate success for missing, mismatched or ignored record receipts', async () => {
    for (const respond of [
      () => receipt(undefined, 'other'),
      () => receipt({}),
      () => receipt({ 文本: 'old', 数字: 2, 复选框: false }),
      () => Response.json({ code: 0 })
    ]) {
      const f = fixture({ respond });
      await expect(
        f.definition.invoke('update-record-fields', input, f.exec)
      ).rejects.toMatchObject({ code: 'feishu_write_unconfirmed' });
      expect(f.requests).toHaveLength(1);
    }
  });

  it('does not reinterpret platform rejection or unknown outcomes as success or expose remote secrets', async () => {
    for (const respond of [
      () => Response.json({ code: 1254002, msg: 'REMOTE_SECRET' }),
      () => new Response('REMOTE_SECRET', { status: 403 }),
      () => {
        throw new Error('REMOTE_SECRET');
      }
    ]) {
      const f = fixture({ respond });
      const error = await f.definition
        .invoke('update-record-fields', input, f.exec)
        .catch((error: unknown) => error);
      expect(error).toMatchObject({ code: 'feishu_write_unconfirmed' });
      expect(String(error)).not.toContain('REMOTE_SECRET');
      expect(f.requests).toHaveLength(1);
    }
  });

  it('bounds response bytes and cancels without confirming a write', async () => {
    let cancelled = false;
    const f = fixture({
      respond: () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              controller.enqueue(new Uint8Array(2 * 1024 * 1024 + 1));
            },
            cancel() {
              cancelled = true;
            }
          })
        )
    });
    await expect(f.definition.invoke('update-record-fields', input, f.exec)).rejects.toMatchObject({
      code: 'feishu_write_unconfirmed'
    });
    expect(cancelled).toBe(true);
    expect(f.requests).toHaveLength(1);
  });

  it('refuses cancellation after host authorization without sending', async () => {
    const f = fixture({
      authorize: async (_selection, _signal, write) => {
        f.controller.abort();
        await write(evidence);
      }
    });
    await expect(f.definition.invoke('update-record-fields', input, f.exec)).rejects.toMatchObject({
      name: 'AbortError'
    });
    expect(f.requests).toEqual([]);
  });

  it('cannot have a host swallow a request failure or skip the write callback', async () => {
    for (const skip of [true, false]) {
      const f = fixture({
        authorize: async (_selection, _signal, write) => {
          if (!skip) await write(evidence).catch(() => undefined);
        },
        respond: () => new Response('{}', { status: 500 })
      });
      await expect(f.definition.invoke('update-record-fields', input, f.exec)).rejects.toThrow();
    }
  });

  it.each(['resolve', 'reject'] as const)(
    'cancels a stalled host and never sends after its late %s',
    async (late) => {
      let enter!: () => void, release!: () => void, reject!: (error: Error) => void;
      const entered = new Promise<void>((resolve) => {
        enter = resolve;
      });
      const gate = new Promise<void>((resolve, no) => {
        release = resolve;
        reject = no;
      });
      const f = fixture({
        authorize: async (_selection, _signal, write) => {
          enter();
          await gate;
          await write(evidence);
        }
      });
      const work = f.definition
        .invoke('update-record-fields', input, f.exec)
        .catch((error: unknown) => error);
      await entered;
      f.controller.abort();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([
          work,
          new Promise((resolve) => {
            timer = setTimeout(() => resolve('still waiting'), 250);
          })
        ]);
        expect(result).toMatchObject({ name: 'AbortError' });
      } finally {
        clearTimeout(timer);
        if (late === 'resolve') release();
        else reject(new Error('private late host error'));
        await work;
      }
      expect(f.requests).toEqual([]);
    }
  );

  it.each([
    'success',
    'revoked',
    'audit-abort',
    'audit-abort-host-error',
    'audit-abort-host-hang',
    'duplicate-inflight'
  ] as const)('uses actual gateway final authorization and audit boundaries: %s', async (mode) => {
    const ctx = new Context();
    let releaseHost!: () => void, sent!: () => void, releaseResponse!: () => void;
    const hostWait = new Promise<void>((resolve) => {
      releaseHost = resolve;
    });
    const sendStarted = new Promise<void>((resolve) => {
      sent = resolve;
    });
    const responseWait = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });
    const f =
      mode === 'duplicate-inflight'
        ? fixture({
            authorize: async (_selection, _signal, write) => {
              const first = write(evidence);
              await sendStarted;
              await write(evidence).catch(() => undefined);
              releaseResponse();
              await first;
            }
          })
        : mode === 'audit-abort-host-error' || mode === 'audit-abort-host-hang'
          ? fixture({
              authorize: async (_selection, _signal, write) => {
                await write(evidence).catch(() => undefined);
                if (mode === 'audit-abort-host-hang') await hostWait;
                throw new Error('host cleanup failed');
              }
            })
          : fixture();
    const trace: string[] = [];
    const gateway = new EgressService(ctx, {
      auditRequired: true,
      auditSink(entry) {
        if (entry.outcome === 'response' && mode.startsWith('audit-abort')) {
          f.controller.abort();
          throw new Error('private audit');
        }
      }
    }).bind({
      tenantId: 'isolated-tenant',
      connectionId: 'isolated-grant',
      call: { runId: 'isolated-run', callId: 'isolated-call' },
      provider: {
        ...feishuProviderDefinition(),
        transport: {
          async prepare() {
            trace.push('prepare');
            return {
              async send() {
                trace.push('send');
                sent();
                if (mode === 'duplicate-inflight') await responseWait;
                return receipt();
              }
            };
          }
        }
      },
      operation: f.definition.operations[0]!,
      obligations: [{ kind: 'egress-check', dataClasses: ['personal-write', 'external-write'] }],
      credential: {
        read: async () => {
          trace.push('authorize');
          if (mode === 'revoked') throw new Error('revoked');
          return { token: 'isolated-token' };
        }
      },
      refresh: false,
      markEffectStarted() {
        trace.push('effect');
      }
    });
    try {
      const work = f.definition.invoke('update-record-fields', input, {
        ...f.exec,
        fetch: gateway
      });
      if (mode === 'success') {
        await expect(work).resolves.toMatchObject({ outcome: 'updated' });
        expect(trace).toEqual(['prepare', 'authorize', 'effect', 'send']);
      } else if (mode === 'audit-abort-host-hang') {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const result = await Promise.race([
            work.catch((error: unknown) => error),
            new Promise((resolve) => {
              timer = setTimeout(() => resolve('still waiting'), 250);
            })
          ]);
          expect(result).toMatchObject({ code: 'egress_audit_failed' });
        } finally {
          clearTimeout(timer);
          releaseHost();
          await work.catch(() => undefined);
        }
      } else if (mode.startsWith('audit-abort')) {
        await expect(work).rejects.toMatchObject({ code: 'egress_audit_failed' });
        await expect(gateway.settle!()).rejects.toMatchObject({ code: 'egress_audit_failed' });
      } else if (mode === 'duplicate-inflight') {
        await expect(work).rejects.toMatchObject({ code: 'feishu_write_unconfirmed' });
        expect(trace.filter((item) => item === 'send')).toHaveLength(1);
      } else {
        await expect(work).rejects.toThrow();
        expect(trace).not.toContain('effect');
        expect(trace).not.toContain('send');
      }
    } finally {
      releaseHost();
      releaseResponse();
      gateway.close!();
      await ctx.fiber.dispose();
    }
  });
});

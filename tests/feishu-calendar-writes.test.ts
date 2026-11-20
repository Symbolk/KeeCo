import { describe, expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import { EgressService, type ConnectorExec, type ProviderDefinition } from '@keeco/connections';
import { createFeishuCalendarWriter } from '../packages/plugins/src/modules/connectors/feishu/calendar-writes.js';
import { feishuProviderDefinition } from '../packages/plugins/src/modules/connectors/feishu/provider.js';

const resource = {
  calendarId: 'feishu.cn_calendar@group.calendar.feishu.cn',
  eventId: 'event-123_0'
};
const writer = () =>
  createFeishuCalendarWriter({ identity: 'user', dataClasses: ['personal-write'] });
const success = (event: unknown) => Response.json({ code: 0, data: { event } });
function fixture(respond: (request: Request) => Promise<Response> | Response) {
  const requests: Request[] = [];
  const controller = new AbortController();
  const exec: ConnectorExec = {
    signal: controller.signal,
    authority: {
      runId: 'isolated-run',
      callId: 'isolated-call',
      operationVersion: '1.0.0',
      idempotencyKey: 'ledger-owned-correlation'
    },
    markEffectStarted: () => {
      throw new Error('adapter must leave marking to final gateway send');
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

describe('Feishu calendar write-back protocols', () => {
  it.each(['update-event', 'delete-event'] as const)(
    'preserves required audit failure when cancellation races with %s response',
    async (operationId) => {
      const ctx = new Context();
      const f = fixture(() => {
        throw new Error('must use gateway');
      });
      const definition = writer();
      const operation = definition.operations.find((item) => item.id === operationId)!;
      let sent = 0;
      const service = new EgressService(ctx, {
        auditRequired: true,
        auditSink(entry) {
          if (entry.outcome === 'response') {
            f.controller.abort();
            throw new Error('private audit diagnostic');
          }
        }
      });
      const gateway = service.bind({
        tenantId: 'isolated-tenant',
        connectionId: 'isolated-grant',
        call: { runId: 'isolated-run', callId: 'isolated-call' },
        provider: {
          ...feishuProviderDefinition(),
          transport: {
            async prepare() {
              return {
                async send() {
                  sent++;
                  return operationId === 'delete-event'
                    ? Response.json({ code: 0, data: {} })
                    : success({ event_id: resource.eventId, summary: 'Updated' });
                }
              };
            }
          }
        },
        operation,
        obligations: [{ kind: 'egress-check', dataClasses: ['personal-write', 'external-write'] }],
        credential: { read: async () => ({ token: 'isolated-credential' }) },
        refresh: false,
        markEffectStarted() {}
      });
      try {
        const input =
          operationId === 'delete-event'
            ? resource
            : { ...resource, changes: { summary: 'Updated' } };
        await expect(
          definition.invoke(operationId, input, { ...f.exec, fetch: gateway })
        ).rejects.toMatchObject({ code: 'egress_audit_failed' });
        expect(f.controller.signal.aborted).toBe(true);
        expect(sent).toBe(1);
        await expect(gateway.settle!()).rejects.toMatchObject({ code: 'egress_audit_failed' });
      } finally {
        gateway.close!();
        await ctx.fiber.dispose();
      }
    }
  );
  it('patches only explicit fields on the original calendar/event and disables bot notification', async () => {
    const f = fixture(() =>
      success({
        event_id: resource.eventId,
        summary: 'Updated',
        description: 'Existing rich text',
        vchat: { password: 'secret' }
      })
    );
    await expect(
      writer().invoke('update-event', { ...resource, changes: { summary: 'Updated' } }, f.exec)
    ).resolves.toEqual({
      ...resource,
      outcome: 'updated',
      event: { event_id: resource.eventId, summary: 'Updated' }
    });
    expect(f.requests).toHaveLength(1);
    const request = f.requests[0]!;
    expect(request.method).toBe('PATCH');
    expect(new URL(request.url).pathname).toBe(
      '/open-apis/calendar/v4/calendars/feishu.cn_calendar%40group.calendar.feishu.cn/events/event-123_0'
    );
    expect(await request.json()).toEqual({ summary: 'Updated', need_notification: false });
    expect(request.headers.has('authorization')).toBe(false);
    expect(request.url).not.toContain('idempotency');
  });
  it('updates paired times and location without widening into recurrence or attendee edits', async () => {
    const startTime = { timestamp: '1793606400', timezone: 'Asia/Shanghai' };
    const endTime = { timestamp: '1793610000', timezone: 'Asia/Shanghai' };
    const location = { name: 'Room 1', address: 'Building 1' };
    const f = fixture(() =>
      success({ event_id: resource.eventId, start_time: startTime, end_time: endTime, location })
    );
    await writer().invoke(
      'update-event',
      { ...resource, changes: { startTime, endTime, location } },
      f.exec
    );
    expect(await f.requests[0]!.json()).toEqual({
      start_time: startTime,
      end_time: endTime,
      location,
      need_notification: false
    });
  });
  it('deletes the exact event and explicitly overrides the platform notification default', async () => {
    const f = fixture(() => Response.json({ code: 0, data: {} }));
    await expect(writer().invoke('delete-event', resource, f.exec)).resolves.toEqual({
      ...resource,
      outcome: 'deleted'
    });
    expect(f.requests[0]!.method).toBe('DELETE');
    expect(new URL(f.requests[0]!.url).searchParams.get('need_notification')).toBe('false');
    expect(await f.requests[0]!.text()).toBe('');
  });
  it('rejects invalid resources, empty patches, rich-text replacement and incomplete time edits before sending', async () => {
    const f = fixture(() => {
      throw new Error('unexpected send');
    });
    const changes = [
      {},
      { description: 'Would discard rich text' },
      { summary: '' },
      { need_notification: true, summary: 'X' },
      { startTime: { date: '2026-11-01' } },
      { startTime: { date: '2026-11-02' }, endTime: { date: '2026-11-01' } },
      {
        startTime: { date: '2026-11-01' },
        endTime: { timestamp: '1793610000', timezone: 'Asia/Shanghai' }
      },
      {
        startTime: { timestamp: '1793606400', timezone: 'Not/AZone' },
        endTime: { timestamp: '1793610000', timezone: 'Not/AZone' }
      }
    ];
    for (const patch of changes)
      await expect(
        writer().invoke('update-event', { ...resource, changes: patch }, f.exec)
      ).rejects.toMatchObject({ code: 'feishu_invalid_input' });
    await expect(
      writer().invoke('delete-event', { ...resource, calendarId: '..' }, f.exec)
    ).rejects.toMatchObject({ code: 'feishu_invalid_input' });
    await expect(
      writer().invoke('delete-event', { ...resource, eventId: '../other' }, f.exec)
    ).rejects.toMatchObject({ code: 'feishu_invalid_input' });
    await expect(writer().invoke('create-event', resource, f.exec)).rejects.toMatchObject({
      code: 'feishu_invalid_input'
    });
    expect(f.requests).toHaveLength(0);
  });
  it('does not claim success if the platform returns another event or ignores a requested change', async () => {
    for (const event of [
      { event_id: 'other', summary: 'Updated' },
      { event_id: resource.eventId, summary: 'Old' }
    ]) {
      const f = fixture(() => success(event));
      await expect(
        writer().invoke('update-event', { ...resource, changes: { summary: 'Updated' } }, f.exec)
      ).rejects.toMatchObject({ code: 'feishu_write_unconfirmed' });
      expect(f.requests).toHaveLength(1);
    }
  });
  it('does not retry unknown transport outcomes or expose upstream diagnostics', async () => {
    const f = fixture(() => {
      throw new Error('private-platform-token');
    });
    await expect(writer().invoke('delete-event', resource, f.exec)).rejects.toMatchObject({
      code: 'feishu_write_unconfirmed',
      message: '飞书操作结果尚未确认，请核对原日程后再决定是否重试。'
    });
    expect(f.requests).toHaveLength(1);
  });
  it('does not reinterpret already-deleted or missing events as a confirmed deletion', async () => {
    const f = fixture(() =>
      Response.json({ code: 193003, msg: 'secret details' }, { status: 403 })
    );
    await expect(writer().invoke('delete-event', resource, f.exec)).rejects.toMatchObject({
      code: 'feishu_write_unconfirmed'
    });
    expect(f.requests).toHaveLength(1);
  });
  it('rejects missing write source classification and never accepts read-only classification', () => {
    for (const options of [
      { identity: 'user' },
      { identity: 'app', dataClasses: [] },
      { identity: 'user', dataClasses: ['personal-read'] }
    ])
      expect(() => createFeishuCalendarWriter(options as never)).toThrow();
  });
  it('preserves cancellation without sending a request', async () => {
    const f = fixture(() => {
      throw new Error('unexpected send');
    });
    f.controller.abort(new Error('revoked'));
    await expect(writer().invoke('delete-event', resource, f.exec)).rejects.toThrow('revoked');
    expect(f.requests).toHaveLength(0);
  });
  it('leaves the effect boundary at the real gateway send after live credential validation', async () => {
    const ctx = new Context();
    const trace: string[] = [];
    const definition = writer();
    const operation = definition.operations.find((item) => item.id === 'delete-event')!;
    const provider: ProviderDefinition = {
      id: 'feishu',
      title: 'Feishu',
      appTypes: ['personal'],
      clientTypes: ['confidential'],
      authMethods: ['oauth-pkce'],
      scopes: {},
      endpoints: { origins: ['https://open.feishu.cn'] },
      hooks: {},
      redirectPolicy: 'manual',
      transport: {
        async prepare() {
          trace.push('prepared');
          return {
            async send() {
              trace.push('sent');
              return Response.json({ code: 0, data: {} });
            }
          };
        }
      }
    };
    try {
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
            return { token: 'isolated-credential' };
          }
        },
        markEffectStarted: () => {
          trace.push('effect');
        }
      });
      const f = fixture(() => {
        throw new Error('must use gateway');
      });
      await definition.invoke('delete-event', resource, { ...f.exec, fetch: gateway });
      expect(trace.slice(-3)).toEqual(['authorized', 'effect', 'sent']);
      expect(trace.filter((item) => item === 'effect')).toHaveLength(1);
      expect(operation.effect).toBe('external-unknown');
      gateway.close?.();
    } finally {
      await ctx.fiber.dispose();
    }
  });
});

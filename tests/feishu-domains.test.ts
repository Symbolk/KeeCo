import { describe, expect, it } from 'vitest';
import { EgressService, type ConnectorExec } from '@keeco/connections';
import { Context } from '@keeco/cordis';
import { createFeishuDomainReaders } from '../packages/plugins/src/modules/feishu/provider/domain-readers.js';
import { feishuProviderDefinition } from '../packages/plugins/src/modules/feishu/provider/provider.js';

function fixture(responses: Response[], identity: 'user' | 'app' = 'user') {
  const requests: Request[] = [];
  const controller = new AbortController();
  const exec: ConnectorExec = {
    signal: controller.signal,
    authority: { runId: 'isolated-run', callId: 'isolated-call', operationVersion: '1.0.0' },
    markEffectStarted: () => {
      throw new Error('read must not start a write');
    },
    fetch: Object.assign(
      async (input: string | URL | Request, init?: RequestInit) => {
        requests.push(new Request(input, init));
        const response = responses.shift();
        if (!response) throw new Error('unexpected request');
        return response;
      },
      { boundOrigins: ['https://open.feishu.cn'] }
    )
  };
  const readers = createFeishuDomainReaders({ identity, dataClasses: ['personal-read'] });
  const invoke = (id: string, operation: string, input: unknown) => {
    const reader = readers.find((item) => item.id === id);
    if (!reader) throw new Error(`missing reader ${id}`);
    return reader.invoke(operation, input, exec);
  };
  return { requests, controller, invoke, readers };
}
const json = (data: unknown) => Response.json({ code: 0, msg: 'success', data });

describe('Feishu domain read protocols', () => {
  it('preserves required audit failure when response audit also cancels the read', async () => {
    const ctx = new Context();
    const f = fixture([]);
    let sends = 0;
    const reader = f.readers.find((entry) => entry.id === 'feishu-documents')!;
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
      provider: {
        ...feishuProviderDefinition(),
        transport: {
          async prepare() {
            return {
              async send() {
                sends++;
                return json({ content: 'Authorized document' });
              }
            };
          }
        }
      },
      operation: reader.operations[0]!,
      call: { runId: 'isolated-run', callId: 'isolated-call' },
      obligations: [{ kind: 'egress-check', dataClasses: ['personal-read'] }],
      credential: { read: async () => ({ token: 'isolated-credential' }) }
    });
    try {
      const failure = await reader
        .invoke(
          'read-document',
          { documentId: 'doc-123' },
          {
            signal: f.controller.signal,
            authority: {
              runId: 'isolated-run',
              callId: 'isolated-call',
              operationVersion: '1.0.0'
            },
            markEffectStarted: () => {
              throw new Error('read must not start a write');
            },
            fetch: gateway
          }
        )
        .catch((error: unknown) => error);
      expect(failure).toMatchObject({ code: 'egress_audit_failed' });
      expect(String(failure)).not.toContain('private audit sink failure');
      expect(sends).toBe(1);
      await expect(gateway.settle!()).rejects.toMatchObject({ code: 'egress_audit_failed' });
    } finally {
      gateway.close?.();
      await ctx.fiber.dispose();
    }
  });

  it('refuses to construct a reader without a verified source classification', () => {
    for (const options of [
      { identity: 'user' },
      { identity: 'user', dataClasses: [] },
      { identity: 'app', dataClasses: ['unknown'] }
    ]) {
      expect(() => createFeishuDomainReaders(options as never)).toThrow();
    }
  });
  it('keeps enterprise source restrictions when a user identity invokes the egress authority', async () => {
    const ctx = new Context();
    try {
      const service = new EgressService(ctx);
      const reader = createFeishuDomainReaders({
        identity: 'user',
        dataClasses: ['enterprise-read']
      }).find((item) => item.id === 'feishu-documents')!;
      expect(() =>
        service.bind({
          tenantId: 'isolated-tenant',
          connectionId: 'isolated-grant',
          provider: feishuProviderDefinition(),
          operation: reader.operations[0]!,
          call: { runId: 'isolated-run', callId: 'isolated-call' },
          obligations: [{ kind: 'egress-check', dataClasses: ['personal-read'] }],
          credential: {
            read: async () => {
              throw new Error('must not read credentials');
            }
          }
        })
      ).toThrow('操作的数据类别未获批准：enterprise-read');
    } finally {
      await ctx.fiber.dispose();
    }
  });
  it('reads document text through the authorized transport without exposing envelope fields', async () => {
    const f = fixture([json({ content: 'Quarterly review', access_token: 'not-content' })]);
    await expect(
      f.invoke('feishu-documents', 'read-document', { documentId: 'doc-123' })
    ).resolves.toEqual({ documentId: 'doc-123', content: 'Quarterly review' });
    expect(f.requests[0]?.url).toBe(
      'https://open.feishu.cn/open-apis/docx/v1/documents/doc-123/raw_content'
    );
    expect(f.requests[0]?.headers.has('authorization')).toBe(false);
  });
  it('reads the Drive root without a selected folder and completes all file pages', async () => {
    const f = fixture([
      json({
        files: [{ token: 'a', name: 'A', type: 'docx' }],
        has_more: true,
        next_page_token: 'next+page'
      }),
      json({ files: [{ token: 'b', name: 'B', type: 'file' }], has_more: false }),
      json({ files: [{ token: 'c', name: 'C', type: 'file' }], has_more: false })
    ]);
    // An omitted folder token reads the Drive root; folder_token is omitted
    // upstream for the root sentinel (`0`, `root` and omitted).
    await expect(f.invoke('feishu-files', 'list-files', {})).resolves.toEqual({
      folderToken: null,
      files: [
        { token: 'a', name: 'A', type: 'docx' },
        { token: 'b', name: 'B', type: 'file' }
      ]
    });
    expect(new URL(f.requests[0]!.url).searchParams.get('page_token')).toBeNull();
    expect(new URL(f.requests[1]!.url).searchParams.get('page_token')).toBe('next+page');
    expect(new URL(f.requests[1]!.url).searchParams.get('folder_token')).toBeNull();
    await expect(
      f.invoke('feishu-files', 'list-files', { folderToken: 'folder' })
    ).resolves.toEqual({
      folderToken: 'folder',
      files: [{ token: 'c', name: 'C', type: 'file' }]
    });
    expect(new URL(f.requests[2]!.url).searchParams.get('folder_token')).toBe('folder');
  });
  it.each([{ has_more: true }, { has_more: true, next_page_token: 'again' }])(
    'rejects incomplete or looping file pagination without returning partial data: %j',
    async (page) => {
      const f = fixture([json({ files: [], ...page }), json({ files: [], ...page })]);
      await expect(
        f.invoke('feishu-files', 'list-files', { folderToken: 'folder' })
      ).rejects.toMatchObject({ code: 'feishu_page_limit' });
    }
  );
  it('reads a bounded sheet range and validates the returned sheet identity', async () => {
    const f = fixture([
      json({
        spreadsheetToken: 'sheet',
        revision: 2,
        valueRange: { range: 'tab!A1:B2', majorDimension: 'ROWS', values: [[1, 'x']] }
      })
    ]);
    await expect(
      f.invoke('feishu-data', 'read-sheet-range', { spreadsheetToken: 'sheet', range: 'tab!A1:B2' })
    ).resolves.toMatchObject({ spreadsheetToken: 'sheet', valueRange: { values: [[1, 'x']] } });
    expect(f.requests[0]?.url).toContain('/sheets/v2/spreadsheets/sheet/values/tab!A1%3AB2');
  });
  it('searches Base records using the read-only POST API and carries the selected table across pages', async () => {
    const f = fixture([
      json({
        items: [{ record_id: 'rec1', fields: { Title: 'One' } }],
        has_more: true,
        page_token: 'cursor'
      }),
      json({ items: [{ record_id: 'rec2', fields: { Title: 'Two' } }], has_more: false })
    ]);
    await expect(
      f.invoke('feishu-data', 'read-base-records', { appToken: 'base', tableId: 'table' })
    ).resolves.toMatchObject({
      appToken: 'base',
      tableId: 'table',
      records: [{ record_id: 'rec1' }, { record_id: 'rec2' }]
    });
    expect(f.requests.map((request) => request.method)).toEqual(['POST', 'POST']);
    expect(
      f.requests.every(
        (request) =>
          new URL(request.url).pathname ===
          '/open-apis/bitable/v1/apps/base/tables/table/records/search'
      )
    ).toBe(true);
    expect(await f.requests[0]!.json()).toEqual({});
  });
  it('returns task details and rejects another task returned by the platform', async () => {
    const f = fixture([
      json({
        task: { guid: 'task-a', summary: 'Review', description: 'Read it', completed_at: '0' }
      }),
      json({ task: { guid: 'task-b', summary: 'Wrong' } })
    ]);
    await expect(
      f.invoke('feishu-todos', 'read-task', { taskGuid: 'task-a' })
    ).resolves.toMatchObject({ task: { guid: 'task-a', summary: 'Review' } });
    await expect(
      f.invoke('feishu-todos', 'read-task', { taskGuid: 'task-a' })
    ).rejects.toMatchObject({ code: 'feishu_response_invalid' });
  });
  it('exports a bounded UTF-8 minutes transcript, without treating JSON errors as transcript text', async () => {
    const f = fixture([
      new Response('00:00 Speaker: Hello', { headers: { 'content-type': 'text/plain' } }),
      Response.json({ code: 2091005, msg: 'private diagnostic' })
    ]);
    const input = { minuteToken: 'obcnq3b9jl72l83w4f149w9c' };
    await expect(f.invoke('feishu-meetings', 'read-transcript', input)).resolves.toEqual({
      ...input,
      content: '00:00 Speaker: Hello',
      format: 'txt'
    });
    await expect(f.invoke('feishu-meetings', 'read-transcript', input)).rejects.toMatchObject({
      code: 'feishu_response_invalid'
    });
  });
  it('reads board nodes preserving provider geometry and content', async () => {
    const boardId = 'Ru8nwrWFOhEmaFbEU2VbPRsHcxb';
    const nodes = [{ id: 'n1', type: 'text_shape', x: 1, y: 2, text: { text: 'Plan' } }];
    const f = fixture([json({ nodes, secret: 'not-content' })]);
    await expect(
      f.invoke('feishu-whiteboards', 'read-nodes', { whiteboardId: boardId })
    ).resolves.toEqual({ whiteboardId: boardId, nodes });
  });
  it('does not expose native approval to user identity and reads it only via the app reader', async () => {
    expect(fixture([]).readers.find((reader) => reader.id === 'feishu-approvals')).toBeUndefined();
    const f = fixture(
      [
        json({
          approval_name: 'Leave',
          status: 'PENDING',
          form: '[]',
          instance_code: 'instance-a',
          task_list: []
        })
      ],
      'app'
    );
    await expect(
      f.invoke('feishu-approvals', 'read-instance', { instanceId: 'instance-a' })
    ).resolves.toMatchObject({
      instanceId: 'instance-a',
      status: 'PENDING',
      approval_name: 'Leave'
    });
  });
  it('rejects unknown operations, path traversal and extra auth fields before sending', async () => {
    const f = fixture([]);
    for (const [operation, input] of [
      ['delete-document', { documentId: 'doc' }],
      ['read-document', { documentId: '../other' }],
      ['read-document', { documentId: 'doc', token: 'secret' }]
    ] as const)
      await expect(f.invoke('feishu-documents', operation, input)).rejects.toMatchObject({
        code: 'feishu_invalid_input'
      });
    expect(f.requests).toHaveLength(0);
  });
  it('preserves cancellation and carries the platform failure detail', async () => {
    const f = fixture([Response.json({ code: 403, msg: 'sensitive-token' }, { status: 403 })]);
    // Unknown business codes keep the provider message on the generic failure
    // so users are not sent down the re-authorization path; known codes map
    // to classified, actionable errors.
    await expect(
      f.invoke('feishu-documents', 'read-document', { documentId: 'doc' })
    ).rejects.toMatchObject({
      code: 'feishu_request_failed',
      message: '飞书读取失败：sensitive-token'
    });
    f.controller.abort(new Error('cancelled'));
    await expect(
      f.invoke('feishu-documents', 'read-document', { documentId: 'doc' })
    ).rejects.toThrow('cancelled');
    expect(f.requests).toHaveLength(1);
  });
  it('rejects a sheet response for another document', async () => {
    const f = fixture([
      json({
        spreadsheetToken: 'other',
        revision: 1,
        valueRange: { range: 'tab!A1:B2', majorDimension: 'ROWS', values: [] }
      })
    ]);
    await expect(
      f.invoke('feishu-data', 'read-sheet-range', { spreadsheetToken: 'sheet', range: 'tab!A1:B2' })
    ).rejects.toMatchObject({ code: 'feishu_response_invalid' });
  });
  it('rejects oversized transcript bodies without returning truncated content', async () => {
    const f = fixture([
      new Response('x'.repeat(10 * 1024 * 1024 + 1), { headers: { 'content-type': 'text/plain' } })
    ]);
    await expect(
      f.invoke('feishu-meetings', 'read-transcript', { minuteToken: 'obcnq3b9jl72l83w4f149w9c' })
    ).rejects.toMatchObject({ code: 'feishu_response_invalid' });
  });
  it('applies the response byte budget to the entire paginated read', async () => {
    const text = 'x'.repeat(6 * 1024 * 1024);
    const f = fixture([
      json({
        items: [{ record_id: 'rec1', fields: { Text: text } }],
        has_more: true,
        page_token: 'next'
      }),
      json({ items: [{ record_id: 'rec2', fields: { Text: text } }], has_more: false })
    ]);
    const outcome = await f
      .invoke('feishu-data', 'read-base-records', { appToken: 'base', tableId: 'table' })
      .then(
        () => 'succeeded',
        (error: { code: string }) => error.code
      );
    expect(outcome).toBe('feishu_response_invalid');
  });
  it('cancels a stalled response body when the invocation is revoked', async () => {
    let started!: () => void;
    const reading = new Promise<void>((resolve) => {
      started = resolve;
    });
    const body = new ReadableStream({
      pull() {
        started();
      }
    });
    const f = fixture([new Response(body, { headers: { 'content-type': 'text/plain' } })]);
    const pending = f.invoke('feishu-meetings', 'read-transcript', {
      minuteToken: 'obcnq3b9jl72l83w4f149w9c'
    });
    await reading;
    f.controller.abort(new Error('revoked'));
    await expect(pending).rejects.toThrow('revoked');
  });
});

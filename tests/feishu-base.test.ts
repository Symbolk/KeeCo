import { describe, expect, it, vi } from 'vitest';
import { type ConnectorExec } from '@keeco/connections';
import { createFeishuBaseConnector } from '../packages/plugins/src/modules/feishu/provider/base.js';

const appToken = 'app123';
const tableId = 'tbl123';
const connector = createFeishuBaseConnector();

function fixture(reply: (req: Request) => unknown | Promise<unknown>) {
  const send = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await reply(new Request(input, init));
    return response instanceof Response ? response : Response.json({ code: 0, data: response });
  });
  const exec: ConnectorExec = {
    authority: { runId: 'run', callId: 'call', idempotencyKey: 'run:call' },
    signal: AbortSignal.timeout(5000),
    fetch: Object.assign(send, { boundOrigins: ['https://open.feishu.cn'] }),
    markEffectStarted: () => {
      throw Error('The gateway marks effects at send time');
    }
  };
  return { send, invoke: (id: string, input: unknown) => connector.invoke(id, input, exec) };
}

describe('Feishu Base reads through the user connection', () => {
  it('reads records by table id and follows the page cursor', async () => {
    const f = fixture((req) => {
      const url = new URL(req.url);
      expect(req.method).toBe('POST');
      expect(url.pathname).toBe(
        `/open-apis/bitable/v1/apps/${appToken}/tables/${tableId}/records/search`
      );
      expect(url.searchParams.get('page_size')).toBe('500');
      return url.searchParams.get('page_token')
        ? { items: [{ record_id: 'rec2', fields: { Name: 'Bob' } }], has_more: false }
        : {
            items: [{ record_id: 'rec1', fields: { Name: 'Alice' } }],
            has_more: true,
            page_token: 'a+b/='
          };
    });
    await expect(f.invoke('read-base-records', { appToken, tableId })).resolves.toEqual({
      appToken,
      tableId,
      records: [
        { record_id: 'rec1', fields: { Name: 'Alice' } },
        { record_id: 'rec2', fields: { Name: 'Bob' } }
      ]
    });
    expect(f.send).toHaveBeenCalledTimes(2);
  });

  it('lists tables', async () => {
    const table = { table_id: 'tbl1', name: 'Table1', revision: 1 };
    const f = fixture((req) => {
      const url = new URL(req.url);
      expect(req.method).toBe('GET');
      expect(url.pathname).toBe(`/open-apis/bitable/v1/apps/${appToken}/tables`);
      expect(url.searchParams.get('page_size')).toBe('100');
      return { items: [table], has_more: false };
    });
    await expect(f.invoke('table-list', { appToken })).resolves.toEqual({
      appToken,
      tables: [table]
    });
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it('lists fields', async () => {
    const field = {
      field_id: 'fld1',
      field_name: 'Name',
      type: 1,
      ui_type: 'Text',
      is_primary: true
    };
    const f = fixture((req) => {
      const url = new URL(req.url);
      expect(url.pathname).toBe(`/open-apis/bitable/v1/apps/${appToken}/tables/${tableId}/fields`);
      return { items: [field], has_more: false };
    });
    await expect(f.invoke('field-list', { appToken, tableId })).resolves.toEqual({
      appToken,
      tableId,
      fields: [field]
    });
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it('accepts a /base/ link and resolves it to the app token', async () => {
    const f = fixture((req) => {
      expect(new URL(req.url).pathname).toContain(`/apps/${appToken}/`);
      return { items: [], has_more: false };
    });
    await expect(
      f.invoke('table-list', {
        appToken: `https://team.feishu.cn/base/${appToken}?table=${tableId}`
      })
    ).resolves.toEqual({ appToken, tables: [] });
  });

  it('refuses an invalid Base reference before calling Feishu', async () => {
    const f = fixture(() => {
      throw Error('Unexpected endpoint');
    });
    await expect(
      f.invoke('table-list', { appToken: 'https://example.com/base/app123' })
    ).rejects.toMatchObject({ code: 'feishu_invalid_input' });
    expect(f.send).not.toHaveBeenCalled();
  });

  it('refuses a malformed table id before calling Feishu', async () => {
    const f = fixture(() => {
      throw Error('Unexpected endpoint');
    });
    await expect(
      f.invoke('read-base-records', { appToken, tableId: 'tbl x' })
    ).rejects.toMatchObject({ code: 'feishu_invalid_input' });
    expect(f.send).not.toHaveBeenCalled();
  });

  it('reports page overflow instead of returning a partial table listing', async () => {
    const f = fixture((req) => {
      const page = new URL(req.url).searchParams.get('page_token') ?? '0';
      return Response.json({
        code: 0,
        data: {
          items: [{ table_id: `tbl${page}`, name: 'T' }],
          has_more: true,
          page_token: String(Number(page) + 1)
        }
      });
    });
    await expect(f.invoke('table-list', { appToken })).rejects.toMatchObject({
      code: 'feishu_page_limit'
    });
    expect(f.send.mock.calls.length).toBeLessThanOrEqual(50);
  });

  it('maps a missing-scope business code', async () => {
    const f = fixture(() =>
      Response.json({ code: 99991679, msg: 'user did not grant the scope' }, { status: 403 })
    );
    await expect(f.invoke('table-list', { appToken })).rejects.toMatchObject({
      code: 'feishu_scope_missing'
    });
  });

  it('advertises the Base read scope alternatives', () => {
    expect(
      connector.operations.find((entry) => entry.id === 'read-base-records')
        ?.requiredScopeAlternatives
    ).toEqual([['base:record:read'], ['base:record:retrieve']]);
    expect(
      connector.operations.find((entry) => entry.id === 'table-list')?.requiredScopeAlternatives
    ).toEqual([['base:table:read']]);
    expect(
      connector.operations.find((entry) => entry.id === 'field-list')?.requiredScopeAlternatives
    ).toEqual([['base:field:read']]);
  });
});

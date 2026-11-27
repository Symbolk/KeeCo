import { describe, expect, it, vi } from 'vitest';
import { type ConnectorExec } from '@keeco/connections';
import { createFeishuSheetsConnector } from '../packages/plugins/src/modules/feishu/provider/sheets.js';

const spreadsheetToken = 'sht123';
const range = 'Sheet1!A1:B2';
const connector = createFeishuSheetsConnector();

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

const rangeReply = {
  spreadsheetToken,
  revision: 1,
  valueRange: {
    range,
    majorDimension: 'ROWS',
    values: [
      ['Name', 'Value'],
      ['Alpha', '1']
    ]
  }
};

describe('Feishu spreadsheet range reading through the user connection', () => {
  it('reads a range by bare token', async () => {
    const f = fixture((req) => {
      const url = new URL(req.url);
      expect(decodeURIComponent(url.pathname)).toBe(
        `/open-apis/sheets/v2/spreadsheets/${spreadsheetToken}/values/${range}`
      );
      expect(url.searchParams.get('valueRenderOption')).toBe('ToString');
      expect(url.searchParams.get('dateTimeRenderOption')).toBe('FormattedString');
      return rangeReply;
    });
    await expect(f.invoke('read-sheet-range', { spreadsheetToken, range })).resolves.toEqual(
      rangeReply
    );
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it('accepts a /sheets/ link and resolves it to the spreadsheet token', async () => {
    const f = fixture((req) => {
      expect(new URL(req.url).pathname).toContain(`/spreadsheets/${spreadsheetToken}/`);
      return rangeReply;
    });
    await expect(
      f.invoke('read-sheet-range', {
        spreadsheetToken: 'https://team.feishu.cn/sheets/sht123?from=share',
        range
      })
    ).resolves.toEqual(rangeReply);
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it('refuses an invalid spreadsheet reference before calling Feishu', async () => {
    const f = fixture(() => {
      throw Error('Unexpected endpoint');
    });
    await expect(
      f.invoke('read-sheet-range', {
        spreadsheetToken: 'https://example.com/sheets/sht123',
        range
      })
    ).rejects.toMatchObject({ code: 'feishu_invalid_input' });
    expect(f.send).not.toHaveBeenCalled();
  });

  it('maps a missing-scope business code', async () => {
    const f = fixture(() =>
      Response.json({ code: 99991679, msg: 'user did not grant the scope' }, { status: 403 })
    );
    await expect(f.invoke('read-sheet-range', { spreadsheetToken, range })).rejects.toMatchObject({
      code: 'feishu_scope_missing'
    });
  });

  it('maps a not-found business code to a sheet-specific error', async () => {
    const f = fixture(() => Response.json({ code: 981003, msg: 'not found' }));
    await expect(f.invoke('read-sheet-range', { spreadsheetToken, range })).rejects.toMatchObject({
      code: 'feishu_sheet_not_found',
      message: expect.stringContaining('sheet_id')
    });
    await expect(f.invoke('cells-get', { spreadsheetToken, range })).rejects.toMatchObject({
      code: 'feishu_sheet_not_found'
    });
  });

  it('reads cell values and formulas with cells-get', async () => {
    const f = fixture((req) => {
      const url = new URL(req.url);
      expect(url.pathname).toContain(`/spreadsheets/${spreadsheetToken}/values/`);
      return url.searchParams.get('valueRenderOption') === 'Formula'
        ? { valueRange: { range, values: [['=A1&B1', '2']] } }
        : { valueRange: { range, values: [['Name', 'Value']] } };
    });
    await expect(f.invoke('cells-get', { spreadsheetToken, range })).resolves.toEqual({
      spreadsheetToken,
      range,
      values: [['Name', 'Value']],
      formulas: [['=A1&B1', '2']]
    });
    expect(f.send).toHaveBeenCalledTimes(2);
  });

  it('limits cells-get to the requested include fields', async () => {
    const f = fixture((req) => {
      const url = new URL(req.url);
      expect(url.searchParams.get('valueRenderOption')).toBe('ToString');
      return { valueRange: { range, values: [['Name', 'Value']] } };
    });
    await expect(
      f.invoke('cells-get', { spreadsheetToken, range, include: ['values'] })
    ).resolves.toEqual({
      spreadsheetToken,
      range,
      values: [['Name', 'Value']]
    });
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it('lists sub-sheets with list-sheets', async () => {
    const sheet = {
      sheet_id: 's1',
      title: 'Sheet1',
      index: 0,
      row_count: 100,
      column_count: 26,
      frozen_row_count: 1,
      frozen_col_count: 0,
      hidden: false
    };
    const f = fixture((req) => {
      const url = new URL(req.url);
      expect(url.pathname).toBe(
        `/open-apis/sheets/v3/spreadsheets/${spreadsheetToken}/sheets/query`
      );
      return { sheets: [sheet] };
    });
    await expect(f.invoke('list-sheets', { spreadsheetToken })).resolves.toEqual({
      spreadsheetToken,
      sheets: [sheet]
    });
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it('refuses an invalid spreadsheet reference for list-sheets', async () => {
    const f = fixture(() => {
      throw Error('Unexpected endpoint');
    });
    await expect(
      f.invoke('list-sheets', { spreadsheetToken: 'https://example.com/sheets/sht123' })
    ).rejects.toMatchObject({ code: 'feishu_invalid_input' });
    expect(f.send).not.toHaveBeenCalled();
  });

  it('refuses a malformed range before calling Feishu', async () => {
    const f = fixture(() => {
      throw Error('Unexpected endpoint');
    });
    // A sheet title with characters outside the sheet_id alphabet must fail at
    // input validation with the list-sheets hint, never as a provider error.
    await expect(
      f.invoke('read-sheet-range', { spreadsheetToken, range: '工作表 1!A1:B2' })
    ).rejects.toMatchObject({ code: 'feishu_invalid_input' });
    await expect(
      f.invoke('cells-get', { spreadsheetToken, range: '工作表 1!A1:B2' })
    ).rejects.toMatchObject({ code: 'feishu_invalid_input' });
    expect(f.send).not.toHaveBeenCalled();
  });

  it('advertises the token or link and the read scope alternatives', () => {
    const operation = connector.operations.find((entry) => entry.id === 'read-sheet-range');
    expect(operation?.inputSchema).toMatchObject({
      type: 'object',
      required: ['spreadsheetToken', 'range'],
      properties: { range: { description: expect.stringContaining('sheet_id') } }
    });
    expect(operation?.requiredScopes).toEqual([]);
    expect(operation?.requiredScopeAlternatives).toEqual([
      ['sheets:spreadsheet:readonly'],
      ['sheets:spreadsheet'],
      ['drive:drive:readonly'],
      ['drive:drive']
    ]);
    expect(
      connector.operations.find((entry) => entry.id === 'cells-get')?.inputSchema
    ).toMatchObject({ type: 'object', required: ['spreadsheetToken', 'range'] });
    expect(
      connector.operations.find((entry) => entry.id === 'list-sheets')?.inputSchema
    ).toMatchObject({ type: 'object', required: ['spreadsheetToken'] });
  });
});

import { describe, expect, it, vi } from 'vitest';
import { type ConnectorExec } from '@keeco/connections';
import { createFeishuDriveConnector } from '../packages/plugins/src/modules/feishu/provider/drive.js';

const folderToken = 'fld123';
const file = (token: string, name: string, type: string) => ({
  token,
  name,
  type,
  parent_token: folderToken
});
const connector = createFeishuDriveConnector();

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

describe('Feishu Drive folder browsing through the user connection', () => {
  it('lists a folder by bare token and follows the page cursor', async () => {
    const f = fixture((req) => {
      const url = new URL(req.url);
      expect(req.method).toBe('GET');
      expect(url.pathname).toBe('/open-apis/drive/v1/files');
      expect(url.searchParams.get('folder_token')).toBe(folderToken);
      expect(url.searchParams.get('page_size')).toBe('200');
      expect(url.searchParams.get('user_id_type')).toBe('open_id');
      return url.searchParams.get('page_token')
        ? {
            files: [file('doc456', 'Plan', 'docx')],
            has_more: false
          }
        : {
            files: [file('fld789', 'Archive', 'folder')],
            has_more: true,
            next_page_token: 'a+b/='
          };
    });
    await expect(f.invoke('list-files', { folderToken })).resolves.toEqual({
      folderToken,
      files: [file('fld789', 'Archive', 'folder'), file('doc456', 'Plan', 'docx')]
    });
    expect(f.send).toHaveBeenCalledTimes(2);
  });

  it('accepts a Drive folder link and resolves it to the folder token', async () => {
    const f = fixture((req) => {
      const url = new URL(req.url);
      expect(url.searchParams.get('folder_token')).toBe(folderToken);
      return { files: [file('doc456', 'Plan', 'docx')], has_more: false };
    });
    await expect(
      f.invoke('list-files', {
        folderToken: 'https://team.feishu.cn/drive/folder/fld123?from=share'
      })
    ).resolves.toEqual({
      folderToken,
      files: [file('doc456', 'Plan', 'docx')]
    });
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it('refuses an invalid folder reference before calling Feishu', async () => {
    const f = fixture(() => {
      throw Error('Unexpected endpoint');
    });
    await expect(
      f.invoke('list-files', { folderToken: 'https://example.com/drive/folder/fld123' })
    ).rejects.toMatchObject({ code: 'feishu_invalid_input' });
    expect(f.send).not.toHaveBeenCalled();
  });

  it('advertises a folder token or link and does not require a narrow scope only', () => {
    const operation = connector.operations.find((entry) => entry.id === 'list-files');
    expect(operation?.inputSchema).toMatchObject({
      type: 'object',
      required: ['folderToken']
    });
    expect(operation?.requiredScopes).toEqual([]);
    expect(operation?.requiredScopeAlternatives).toEqual([
      ['space:document:retrieve'],
      ['drive:drive:readonly'],
      ['drive:drive']
    ]);
  });
});

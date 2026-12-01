import { describe, expect, it, vi } from 'vitest';
import { type ConnectorExec } from '@keeco/connections';
import { createFeishuMinutesConnector } from '../packages/plugins/src/modules/feishu/provider/minutes.js';

const minuteToken = 'abcdefghijklmnopqrstuvwx';
const connector = createFeishuMinutesConnector();

function fixture(reply: (req: Request) => Response | Promise<Response>) {
  const send = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    reply(new Request(input, init))
  );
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

describe('Feishu Minutes transcript reading through the user connection', () => {
  it('reads a transcript by bare minute token', async () => {
    const f = fixture(() => new Response('speaker A: hello\nspeaker B: hi'));
    await expect(f.invoke('read-transcript', { minuteToken })).resolves.toEqual({
      minuteToken,
      format: 'txt',
      content: 'speaker A: hello\nspeaker B: hi'
    });
    const url = new URL(f.send.mock.calls[0]![0] as string);
    expect(url.pathname).toBe(`/open-apis/minutes/v1/minutes/${minuteToken}/transcript`);
    expect(url.searchParams.get('file_format')).toBe('txt');
    expect(url.searchParams.get('need_speaker')).toBe('true');
    expect(url.searchParams.get('need_timestamp')).toBe('true');
  });

  it('accepts a /minutes/ link and resolves it to the minute token', async () => {
    const f = fixture(() => new Response('hello'));
    await expect(
      f.invoke('read-transcript', {
        minuteToken: `https://team.feishu.cn/minutes/${minuteToken}?from=share`
      })
    ).resolves.toEqual({ minuteToken, format: 'txt', content: 'hello' });
  });

  it('reports a short minute token as an input error', async () => {
    const f = fixture(() => new Response('hello'));
    await expect(f.invoke('read-transcript', { minuteToken: 'short' })).rejects.toMatchObject({
      code: 'feishu_invalid_input'
    });
  });

  it('refuses an invalid minute reference before calling Feishu', async () => {
    const f = fixture(() => {
      throw Error('Unexpected endpoint');
    });
    await expect(
      f.invoke('read-transcript', { minuteToken: 'https://example.com/minutes/minute123' })
    ).rejects.toMatchObject({ code: 'feishu_invalid_input' });
    expect(f.send).not.toHaveBeenCalled();
  });

  it('maps a missing-scope business code', async () => {
    const f = fixture(() =>
      Response.json({ code: 99991679, msg: 'user did not grant the scope' }, { status: 403 })
    );
    await expect(f.invoke('read-transcript', { minuteToken })).rejects.toMatchObject({
      code: 'feishu_scope_missing'
    });
  });

  it('maps a minute permission denial to a clear message', async () => {
    const f = fixture(() =>
      Response.json({ code: 2091005, msg: 'permission deny' }, { status: 403 })
    );
    await expect(f.invoke('read-transcript', { minuteToken })).rejects.toMatchObject({
      code: 'feishu_permission_denied',
      message: expect.stringContaining('妙记')
    });
  });

  it('searches minutes with the query and filters, following the page cursor', async () => {
    const f = fixture(async (req) => {
      const url = new URL(req.url);
      expect(req.method).toBe('POST');
      expect(url.pathname).toBe('/open-apis/minutes/v1/minutes/search');
      expect(url.searchParams.get('page_size')).toBe('20');
      expect(await req.json()).toEqual({
        query: 'budget',
        filter: {
          owner_ids: ['ou_owner'],
          participant_ids: ['ou_member'],
          create_time: { start_time: '2026-11-01T00:00:00Z' }
        },
        sorter: 'create_time_desc'
      });
      return Response.json(
        url.searchParams.get('page_token')
          ? {
              code: 0,
              data: { items: [{ token: 'obc2', display_info: 'Second' }], has_more: false }
            }
          : {
              code: 0,
              data: {
                items: [{ token: 'obc1', display_info: 'First' }],
                has_more: true,
                page_token: 'a+b/='
              }
            }
      );
    });
    await expect(
      f.invoke('search', {
        query: 'budget',
        ownerIds: ['ou_owner'],
        participantIds: ['ou_member'],
        startTime: '2026-11-01T00:00:00Z'
      })
    ).resolves.toEqual({
      items: [
        { token: 'obc1', display_info: 'First' },
        { token: 'obc2', display_info: 'Second' }
      ]
    });
    expect(f.send).toHaveBeenCalledTimes(2);
  });

  it('reads only the basic minute info with detail', async () => {
    const f = fixture((req) => {
      const url = new URL(req.url);
      expect(url.pathname).toBe(`/open-apis/minutes/v1/minutes/${minuteToken}`);
      return Response.json({
        code: 0,
        data: { title: 'Weekly sync', note_id: 'note123' }
      });
    });
    await expect(f.invoke('detail', { minuteToken })).resolves.toEqual({
      minuteToken,
      title: 'Weekly sync',
      noteId: 'note123'
    });
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it('reads the requested artifacts with artifacts', async () => {
    const f = fixture((req) => {
      const url = new URL(req.url);
      expect(url.pathname).toBe(`/open-apis/minutes/v1/minutes/${minuteToken}/artifacts`);
      return Response.json({
        code: 0,
        data: {
          summary: 'Summary',
          minute_todos: [{ text: 'Follow up' }],
          minute_chapters: [{ title: 'Intro' }],
          keywords: ['budget'],
          transcript: 'speaker: hello'
        }
      });
    });
    await expect(
      f.invoke('artifacts', {
        minuteToken,
        summary: true,
        todo: true,
        chapter: true,
        keyword: true,
        transcript: true
      })
    ).resolves.toEqual({
      minuteToken,
      summary: 'Summary',
      todos: [{ text: 'Follow up' }],
      chapters: [{ title: 'Intro' }],
      keywords: ['budget'],
      transcript: 'speaker: hello'
    });
  });

  it('returns all artifacts when no artifact flag is set', async () => {
    const f = fixture((req) => {
      const url = new URL(req.url);
      expect(url.pathname).toBe(`/open-apis/minutes/v1/minutes/${minuteToken}/artifacts`);
      return Response.json({
        code: 0,
        data: { summary: 'Summary', keywords: ['budget'] }
      });
    });
    await expect(f.invoke('artifacts', { minuteToken })).resolves.toEqual({
      minuteToken,
      summary: 'Summary',
      todos: [],
      chapters: [],
      keywords: ['budget'],
      transcript: ''
    });
  });

  it('reports page overflow instead of returning partial search results', async () => {
    const f = fixture((req) => {
      const page = new URL(req.url).searchParams.get('page_token') ?? '0';
      return Response.json({
        code: 0,
        data: {
          items: [{ token: minuteToken }],
          has_more: true,
          page_token: String(Number(page) + 1)
        }
      });
    });
    await expect(f.invoke('search', {})).rejects.toMatchObject({
      code: 'feishu_page_limit'
    });
    expect(f.send.mock.calls.length).toBeLessThanOrEqual(50);
  });

  it('advertises the transcript scope', () => {
    const operation = connector.operations.find((entry) => entry.id === 'read-transcript');
    expect(operation?.inputSchema).toMatchObject({
      type: 'object',
      required: ['minuteToken']
    });
    expect(operation?.requiredScopeAlternatives).toEqual([['minutes:minutes.transcript:export']]);
    expect(
      connector.operations.find((entry) => entry.id === 'detail')?.requiredScopeAlternatives
    ).toEqual([['minutes:minutes.basic:read']]);
    expect(
      connector.operations.find((entry) => entry.id === 'artifacts')?.requiredScopeAlternatives
    ).toEqual([['minutes:minutes.artifacts:read']]);
  });
});

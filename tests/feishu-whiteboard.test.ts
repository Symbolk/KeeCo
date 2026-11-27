import { describe, expect, it, vi } from 'vitest';
import { type ConnectorExec } from '@keeco/connections';
import { createFeishuWhiteboardConnector } from '../packages/plugins/src/modules/feishu/provider/whiteboard.js';

const whiteboardId = 'board1234567890abcdefgh';
const connector = createFeishuWhiteboardConnector();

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

describe('Feishu whiteboard reads through the user connection', () => {
  it('reads the raw node structure', async () => {
    const f = fixture((req) => {
      const url = new URL(req.url);
      expect(url.pathname).toBe(`/open-apis/board/v1/whiteboards/${whiteboardId}/nodes`);
      return Response.json({
        code: 0,
        data: { nodes: [{ id: 'n1', type: 'rect', text: 'hello' }] }
      });
    });
    await expect(f.invoke('read-nodes', { whiteboardId })).resolves.toEqual({
      whiteboardId,
      nodes: [{ id: 'n1', type: 'rect', text: 'hello' }]
    });
  });

  it('accepts a /board/ link and resolves it to the whiteboard token', async () => {
    const f = fixture(() => Response.json({ code: 0, data: { nodes: [] } }));
    await expect(
      f.invoke('read-nodes', {
        whiteboardId: `https://qcn9qn1dsxkk.feishu.cn/board/${whiteboardId}`
      })
    ).resolves.toEqual({ whiteboardId, nodes: [] });
    const url = new URL(f.send.mock.calls[0]![0] as string);
    expect(url.pathname).toBe(`/open-apis/board/v1/whiteboards/${whiteboardId}/nodes`);
  });

  it('exports a preview image as base64 with its mime type', async () => {
    const bytes = new Uint8Array([137, 80, 78, 71]);
    const f = fixture(() => new Response(bytes, { headers: { 'content-type': 'image/png' } }));
    await expect(f.invoke('export-preview', { whiteboardId })).resolves.toEqual({
      whiteboardId,
      mimeType: 'image/png',
      sizeBytes: bytes.byteLength,
      base64: Buffer.from(bytes).toString('base64')
    });
    const url = new URL(f.send.mock.calls[0]![0] as string);
    expect(url.pathname).toBe(`/open-apis/board/v1/whiteboards/${whiteboardId}/download_as_image`);
  });

  it('exports an SVG through the export endpoint', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>';
    const f = fixture(async (req) => {
      const url = new URL(req.url);
      expect(req.method).toBe('POST');
      expect(url.pathname).toBe(`/open-apis/board/v1/whiteboards/${whiteboardId}/export`);
      expect(await req.json()).toEqual({ export_type: 'svg' });
      return Response.json({
        code: 0,
        data: { content: Buffer.from(svg).toString('base64'), mime_type: 'image/svg+xml' }
      });
    });
    await expect(f.invoke('export-svg', { whiteboardId })).resolves.toEqual({
      whiteboardId,
      mimeType: 'image/svg+xml',
      svg
    });
  });

  it('extracts a single Mermaid source block', async () => {
    const f = fixture(() =>
      Response.json({
        code: 0,
        data: {
          nodes: [{ id: 'n1', type: 'code', syntax: { code: 'graph TD; A-->B', syntax_type: 2 } }]
        }
      })
    );
    await expect(f.invoke('export-source', { whiteboardId })).resolves.toEqual({
      whiteboardId,
      code: 'graph TD; A-->B',
      syntaxType: 'mermaid',
      reason: null
    });
  });

  it('reports multiple or missing source blocks instead of guessing', async () => {
    const multiple = fixture(() =>
      Response.json({
        code: 0,
        data: {
          nodes: [
            { id: 'n1', syntax: { code: 'a', syntax_type: 1 } },
            { id: 'n2', syntax: { code: 'b', syntax_type: 2 } }
          ]
        }
      })
    );
    await expect(multiple.invoke('export-source', { whiteboardId })).resolves.toMatchObject({
      reason: 'multiple',
      code: null
    });

    const none = fixture(() => Response.json({ code: 0, data: { nodes: [] } }));
    await expect(none.invoke('export-source', { whiteboardId })).resolves.toMatchObject({
      reason: 'none',
      code: null
    });
  });

  it('refuses an invalid whiteboard reference before calling Feishu', async () => {
    const f = fixture(() => {
      throw Error('Unexpected endpoint');
    });
    await expect(
      f.invoke('read-nodes', { whiteboardId: 'https://example.com/whiteboard/board123' })
    ).rejects.toMatchObject({ code: 'feishu_invalid_input' });
    expect(f.send).not.toHaveBeenCalled();
  });

  it('advertises the whiteboard read scope for every operation', () => {
    for (const id of ['read-nodes', 'export-preview', 'export-svg', 'export-source']) {
      const operation = connector.operations.find((entry) => entry.id === id);
      expect(operation?.requiredScopeAlternatives).toEqual([['board:whiteboard:node:read']]);
      expect(operation?.inputSchema).toMatchObject({ required: ['whiteboardId'] });
    }
  });
});

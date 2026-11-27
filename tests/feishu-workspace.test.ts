import { describe, expect, it, vi } from 'vitest';
import { type ConnectorExec } from '@keeco/connections';
import { createFeishuWorkspaceConnector } from '../packages/plugins/src/modules/feishu/provider/workspace.js';

const root = 'https://open.feishu.cn/open-apis/';
const docId = 'dox123';
const wikiNode = {
  node_token: 'wik123',
  space_id: '12345',
  obj_type: 'docx',
  obj_token: docId,
  title: 'Product',
  has_child: true
};
const block = (text: string) => ({
  block_id: 'p1',
  block_type: 2,
  parent_id: docId,
  text: { elements: [{ text_run: { content: text } }] }
});
const connector = createFeishuWorkspaceConnector();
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

describe('Feishu documents and wikis through a single user connection', () => {
  it('reads a linked document through its wiki object token, preserving pagination across an empty visible page', async () => {
    const link = 'https://team.feishu.cn/wiki/wik123?from=share#part';
    const f = fixture((req) => {
      const url = new URL(req.url);
      expect(req.method).toBe('GET');
      expect(url.origin).toBe('https://open.feishu.cn');
      switch (url.pathname.replace('/open-apis/', '')) {
        case 'wiki/v2/spaces':
          expect(url.searchParams.get('page_size')).toBe('1');
          return { items: [{ name: 'Team', space_id: '12345' }], has_more: false };
        case 'wiki/v2/spaces/get_node':
          expect(url.searchParams.get('token')).toBe(wikiNode.node_token);
          return { node: wikiNode };
        case 'wiki/v2/spaces/12345/nodes':
          expect(url.searchParams.get('parent_node_token')).toBe(wikiNode.node_token);
          return url.searchParams.get('page_token') === 'a+b/='
            ? { items: [{ ...wikiNode, obj_type: 'sheet' }], has_more: false }
            : { items: [], has_more: true, page_token: 'a+b/=' };
        case 'docx/v1/documents/dox123/raw_content':
          return { content: 'Draft text' };
        default:
          throw Error('Unexpected endpoint');
      }
    });
    await expect(f.invoke('list-wiki-spaces', { pageSize: 1 })).resolves.toMatchObject({
      items: [{ space_id: '12345' }],
      nextPageToken: null
    });
    const node = (await f.invoke('get-wiki-node', { nodeToken: link })) as typeof wikiNode;
    const selection = { spaceId: node.space_id, parentNodeToken: link };
    const first = (await f.invoke('list-wiki-nodes', selection)) as { nextPageToken: string };
    expect(first).toEqual({ items: [], nextPageToken: 'a+b/=' });
    await expect(
      f.invoke('list-wiki-nodes', { ...selection, pageToken: first.nextPageToken })
    ).resolves.toMatchObject({
      items: [{ obj_type: 'sheet' }],
      nextPageToken: null
    });
    await expect(f.invoke('read-document', { documentId: node.obj_token })).resolves.toEqual({
      documentId: docId,
      content: 'Draft text'
    });
  });

  it('creates once and returns a usable folder-tenant link before any separately authorized append', async () => {
    const f = fixture(async (req) => {
      expect(req.method).toBe('POST');
      if (req.url === root + 'docx/v1/documents') {
        expect(await req.json()).toEqual({ title: '周报', folder_token: 'fld123' });
        return { document: { document_id: docId, revision_id: 1, title: '周报' } };
      }
      const url = new URL(req.url);
      expect(url.pathname).toBe('/open-apis/docx/v1/documents/dox123/blocks/dox123/children');
      expect(await req.json()).toEqual({
        index: -1,
        children: [{ block_type: 2, text: { elements: [{ text_run: { content: '正文' } }] } }]
      });
      return {
        children: [block('正文')],
        client_token: url.searchParams.get('client_token'),
        document_revision_id: 2
      };
    });
    const doc = (await f.invoke('create-document', {
      title: '周报',
      folderToken: 'https://team.feishu.cn/drive/folder/fld123?from=share'
    })) as { url: string };
    expect(doc.url).toBe('https://team.feishu.cn/docx/dox123');
    expect(f.send).toHaveBeenCalledTimes(1);
    await expect(
      f.invoke('append-paragraphs', { documentId: doc.url, paragraphs: ['正文'] })
    ).resolves.toEqual({ documentId: docId, blockIds: ['p1'], revisionId: 2 });
  });

  it('appends with a bare document id and a JSON-encoded paragraphs string', async () => {
    const f = fixture(async (req) => {
      const url = new URL(req.url);
      expect(url.pathname).toBe('/open-apis/docx/v1/documents/dox123/blocks/dox123/children');
      expect(await req.json()).toEqual({
        index: -1,
        children: [
          { block_type: 2, text: { elements: [{ text_run: { content: '第一段' } }] } },
          { block_type: 2, text: { elements: [{ text_run: { content: '第二段' } }] } }
        ]
      });
      return {
        children: [
          { ...block('第一段'), block_id: 'p1' },
          { ...block('第二段'), block_id: 'p2' }
        ],
        client_token: url.searchParams.get('client_token'),
        document_revision_id: 2
      };
    });
    await expect(
      f.invoke('append-paragraphs', {
        documentId: docId,
        paragraphs: '["第一段","第二段"]'
      })
    ).resolves.toEqual({ documentId: docId, blockIds: ['p1', 'p2'], revisionId: 2 });
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it('names the invalid field when the append input is rejected', async () => {
    const f = fixture(() => {
      throw Error('Unexpected endpoint');
    });
    await expect(
      f.invoke('append-paragraphs', { documentId: docId, paragraphs: 'not json' })
    ).rejects.toMatchObject({
      code: 'feishu_invalid_input',
      message: expect.stringContaining('paragraphs')
    });
    expect(f.send).not.toHaveBeenCalled();
  });

  it('advertises append-paragraphs paragraphs as an array', () => {
    const operation = connector.operations.find((entry) => entry.id === 'append-paragraphs');
    expect(operation?.inputSchema).toMatchObject({
      properties: { paragraphs: { type: 'array' } }
    });
  });

  it.each(['mismatched receipt', 'provider failure'])(
    'reports an uncertain append without replay (%s)',
    async (mode) => {
      const f = fixture((req) =>
        mode === 'provider failure'
          ? new Response(null, { status: 503 })
          : {
              children: [block('other text')],
              client_token: new URL(req.url).searchParams.get('client_token'),
              document_revision_id: 5
            }
      );
      await expect(
        f.invoke('append-paragraphs', { documentId: docId, paragraphs: ['paragraph'] })
      ).rejects.toMatchObject({ code: 'feishu_write_unconfirmed' });
      expect(f.send).toHaveBeenCalledTimes(1);
    }
  );

  it.each(['same', 'edited', 'formatted'])(
    'checks the original paragraph and its current shape before replacement (%s)',
    async (state) => {
      const existing = block(state === 'edited' ? 'changed' : 'original');
      if (state === 'formatted')
        Object.assign(existing.text.elements[0]!.text_run, { text_element_style: { bold: true } });
      const writes: Request[] = [];
      const f = fixture(async (req) => {
        const url = new URL(req.url);
        if (url.pathname.endsWith('/blocks')) return { items: [existing], has_more: false };
        if (url.pathname.endsWith('/' + docId))
          return { document: { document_id: docId, revision_id: 6 } };
        expect(url.pathname).toBe('/open-apis/docx/v1/documents/dox123/blocks/p1');
        expect(url.searchParams.get('document_revision_id')).toBe('6');
        if (req.method === 'GET') return { block: existing };
        expect(req.method).toBe('PATCH');
        writes.push(req);
        expect(await req.json()).toEqual({
          update_text_elements: { elements: [{ text_run: { content: 'new' } }] }
        });
        return {
          block: block('new'),
          document_revision_id: 7,
          client_token: url.searchParams.get('client_token')
        };
      });
      const listed = await f.invoke('list-document-blocks', { documentId: docId });
      expect(listed).toEqual({
        documentId: docId,
        nextPageToken: null,
        blocks: [
          {
            blockId: 'p1',
            blockType: 2,
            ...(state === 'formatted' ? {} : { text: existing.text.elements[0]!.text_run.content })
          }
        ]
      });
      const result = f.invoke('replace-text-block', {
        documentId: docId,
        blockId: 'p1',
        expectedText: 'original',
        text: 'new'
      });
      if (state === 'same') {
        await expect(result).resolves.toMatchObject({
          outcome: 'updated',
          documentId: docId,
          blockId: 'p1'
        });
        expect(writes).toHaveLength(1);
      } else {
        await expect(result).rejects.toMatchObject({ code: 'feishu_document_write_denied' });
        expect(writes).toHaveLength(0);
      }
    }
  );

  it('accepts a numeric string pageSize for list-wiki-spaces', async () => {
    const f = fixture((req) => {
      const url = new URL(req.url);
      expect(url.pathname).toBe('/open-apis/wiki/v2/spaces');
      expect(url.searchParams.get('page_size')).toBe('1');
      return { items: [{ name: 'Team', space_id: '12345' }], has_more: false };
    });
    await expect(f.invoke('list-wiki-spaces', { pageSize: '1' })).resolves.toMatchObject({
      items: [{ space_id: '12345' }],
      nextPageToken: null
    });
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it('points a missing wiki node at the space and node tools', async () => {
    const f = fixture(() => Response.json({ code: 981003, msg: 'not found' }));
    await expect(f.invoke('get-wiki-node', { nodeToken: 'node123' })).rejects.toMatchObject({
      code: 'feishu_wiki_node_not_found',
      message: expect.stringContaining('space ID')
    });
  });

  it('describes that a space id is not a wiki node token', () => {
    const operation = connector.operations.find((entry) => entry.id === 'get-wiki-node');
    expect(operation?.inputSchema).toMatchObject({
      properties: { nodeToken: { description: expect.stringContaining('space ID') } }
    });
  });

  it('returns the embedded whiteboard token from a document block', async () => {
    const boardToken = 'board1234567890abcdefgh';
    const f = fixture(() => ({
      items: [{ block_id: 'block1', block_type: 43, board: { token: boardToken } }],
      has_more: false
    }));
    const listed = await f.invoke('list-document-blocks', { documentId: docId });
    expect(listed).toEqual({
      documentId: docId,
      nextPageToken: null,
      blocks: [{ blockId: 'block1', blockType: 43, boardToken }]
    });
  });

  it('rejects extra fields, foreign origins, wrong link types and non-advancing Wiki cursors', async () => {
    const f = fixture(() => ({ items: [], has_more: true, page_token: 'same' }));
    for (const nodeToken of [
      'https://team.feishu.cn.example.org/wiki/123',
      'https://team.feishu.cn/docx/123',
      'https://user@team.feishu.cn/wiki/123'
    ]) {
      await expect(f.invoke('get-wiki-node', { nodeToken })).rejects.toMatchObject({
        code: 'feishu_invalid_input'
      });
    }
    await expect(
      f.invoke('create-document', {
        title: 'title',
        folderToken: 'folder',
        accessToken: 'unexpected'
      })
    ).rejects.toMatchObject({ code: 'feishu_invalid_input' });
    expect(f.send).not.toHaveBeenCalled();
    await expect(f.invoke('list-wiki-spaces', { pageToken: 'same' })).rejects.toMatchObject({
      code: 'feishu_response_invalid'
    });
  });
});

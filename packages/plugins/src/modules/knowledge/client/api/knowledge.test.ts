import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@keeco/shared/api/errors';
import { setClientApp } from '@keeco/shared/api/clientApp';
import { markSessionAbsent, markSessionPresent } from '@keeco/shared/api/session';
import { setActiveTenantScope } from '@keeco/shared/api/tenantScope';
import {
  knowledgeBaseCanRetrieve,
  knowledgeSelectionGrant,
  selfKnowledgeApi,
  tenantKnowledgeApi
} from '@keeco/plugins/builtin/knowledge/client/api/knowledge';
import { type KnowledgeBase } from '@keeco/shared/api/types/knowledge';

const fetchMock = vi.fn();

function logicalPath(value: unknown): string {
  const url = new URL(String(value), 'http://localhost');
  url.searchParams.delete('tid');
  url.searchParams.delete('tenantId');
  return `${url.pathname}${url.search}`;
}

function logicalMethod(init: RequestInit): string {
  return String(init.method);
}

const base: KnowledgeBase = {
  id: 'kb-1',
  tenantId: 'tenant-1',
  ownerUserId: 'user-1',
  name: '产品手册',
  description: '对外产品的使用手册',
  kind: 'vector',
  config: {},
  visibility: 'tenant',
  engineType: 'ragflow',
  engineDatasetId: 'ds-1',
  engineConfig: {},
  status: 'ready',
  itemCount: 12,
  enabled: true,
  createdAt: '2026-08-01T08:00:00Z',
  updatedAt: '2026-08-20T10:00:00Z'
};

const document = {
  id: 'doc-1',
  tenantId: 'tenant-1',
  knowledgeBaseId: 'kb-1',
  name: 'manual.md',
  mimeType: 'text/markdown',
  sizeBytes: 2048,
  checksum: 'sha256:abc',
  uploaderUserId: 'user-1',
  status: 'indexed',
  parseProgress: 100,
  engineDocumentId: 'engine-doc-1',
  createdAt: '2026-08-20T08:00:00Z',
  updatedAt: '2026-08-20T08:01:00Z'
};

describe('knowledgeApi', () => {
  it('sends only normalized platform ids in the knowledge contract restriction', () => {
    expect(knowledgeSelectionGrant([])).toBeUndefined();
    expect(knowledgeSelectionGrant([' b ', 'a', 'a'])).toEqual({
      contract: 'harness.knowledge.v1',
      knowledgeBaseIds: ['a', 'b']
    });
    expect(() => knowledgeSelectionGrant(Array.from({ length: 9 }, (_, i) => `kb-${i}`))).toThrow();
    expect(knowledgeBaseCanRetrieve(base)).toBe(true);
    const unavailable: Partial<KnowledgeBase>[] = [
      { enabled: false },
      { engineDatasetId: '' },
      { engineType: '' },
      { status: 'failed' }
    ];
    for (const change of unavailable) {
      expect(knowledgeBaseCanRetrieve({ ...base, ...change })).toBe(false);
    }
  });
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    markSessionPresent();
    setClientApp('app');
    setActiveTenantScope('7Qx4mN9pL2aZ');
  });

  afterEach(() => {
    fetchMock.mockReset();
    markSessionAbsent();
    setActiveTenantScope(null);
    vi.unstubAllGlobals();
  });

  it('unwraps the tenant list envelope over the POST query route', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [base] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );

    await expect(tenantKnowledgeApi.list()).resolves.toEqual([base]);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe('/api/v1/knowledge/query');
    expect(logicalMethod(init)).toBe('POST');
  });

  it('lists self-scope bases through the self surface', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [{ ...base, visibility: 'private' }] }), {
        status: 200
      })
    );

    await expect(selfKnowledgeApi.list()).resolves.toEqual([
      expect.objectContaining({ visibility: 'private' })
    ]);
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe('/api/self/v1/knowledge/query');
  });

  it('rejects bootstrap stub payloads instead of exposing them as bases', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ handler: 'tenant.knowledge.list', status: 'stub' }), {
        status: 200
      })
    );

    await expect(tenantKnowledgeApi.list()).rejects.toBeInstanceOf(ApiError);
  });

  it('uploads a document as multipart with the base and file fields', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(document), { status: 201 }));

    const file = new File(['# 手册'], 'manual.md', { type: 'text/markdown' });
    await expect(tenantKnowledgeApi.uploadDocument('kb-1', file)).resolves.toEqual(document);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe('/api/v1/knowledge/documents');
    expect(logicalMethod(init)).toBe('POST');
    const rawBody = init.body as FormData;
    expect(rawBody.get('knowledgeBaseId')).toBe('kb-1');
    const sent = rawBody.get('file') as File;
    expect(sent.name).toBe('manual.md');
    expect(sent.type).toBe('text/markdown');
  });

  it('lists chunks with the base and document in the query string', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [{ id: 'chunk-1', content: '第一段' }] }), {
        status: 200
      })
    );

    await expect(selfKnowledgeApi.listChunks('kb-1', 'doc-1')).resolves.toEqual([
      { id: 'chunk-1', content: '第一段' }
    ]);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe(
      '/api/self/v1/knowledge/chunks/query?knowledgeBaseId=kb-1&documentId=doc-1'
    );
    expect(logicalMethod(init)).toBe('POST');
  });

  it('sends chunk content as JSON on add and update', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'chunk-2', content: '新切片' }), { status: 201 })
    );
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'chunk-1', content: '改后' }), { status: 200 })
    );

    await tenantKnowledgeApi.addChunk('kb-1', 'doc-1', '新切片');
    await tenantKnowledgeApi.updateChunk('kb-1', 'doc-1', 'chunk-1', '改后');

    const [, addInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(addInit.body))).toEqual({ content: '新切片' });
    const [updateUrl, updateInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(logicalPath(updateUrl)).toBe(
      '/api/v1/knowledge/chunks/update?knowledgeBaseId=kb-1&documentId=doc-1&chunkId=chunk-1'
    );
    expect(JSON.parse(String(updateInit.body))).toEqual({ content: '改后' });
  });

  it('queries workflow usage and retrieval through their POST routes', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [{ workflowId: 'wf-1', name: '客服问答', version: 2, source: 'input' }]
        }),
        { status: 200 }
      )
    );
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ data: [{ text: '片段', score: 0.9, sourceRef: 'manual.md' }] }),
        { status: 200 }
      )
    );

    await expect(tenantKnowledgeApi.listWorkflowUsage('kb-1')).resolves.toEqual([
      { workflowId: 'wf-1', name: '客服问答', version: 2, source: 'input' }
    ]);
    await expect(
      tenantKnowledgeApi.retrieve('kb-1', { query: '如何退货', topK: 5 })
    ).resolves.toEqual([{ text: '片段', score: 0.9, sourceRef: 'manual.md' }]);

    const [usageUrl] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(usageUrl)).toBe('/api/v1/knowledge/workflow-usage?knowledgeBaseId=kb-1');
    const [retrievalUrl] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(logicalPath(retrievalUrl)).toBe(
      '/api/v1/knowledge/retrieval/query?knowledgeBaseId=kb-1'
    );
  });
});

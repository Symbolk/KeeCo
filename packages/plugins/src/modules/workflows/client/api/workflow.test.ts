import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@keeco/shared/api/errors';
import { setClientApp } from '@keeco/shared/api/clientApp';
import { markSessionAbsent, markSessionPresent } from '@keeco/shared/api/session';
import { setActiveTenantScope } from '@keeco/shared/api/tenantScope';
import { workflowApi } from '@keeco/plugins/builtin/workflows/client/api/workflow';

const fetchMock = vi.fn();

function logicalPath(value: unknown): string {
  const url = new URL(String(value), 'http://localhost');
  url.searchParams.delete('tid');
  return `${url.pathname}${url.search}`;
}

function logicalMethod(init: RequestInit): string {
  return String(init.method);
}

describe('workflowApi', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    markSessionPresent();
    setClientApp('admin');
    setActiveTenantScope('7Qx4mN9pL2aZ');
  });

  afterEach(() => {
    fetchMock.mockReset();
    markSessionAbsent();
    setActiveTenantScope(null);
    vi.unstubAllGlobals();
  });

  it('accepts a bare workflow array from the control-plane contract', async () => {
    const workflows = [
      {
        id: 'workflow-1',
        name: '报销工作流',
        description: '处理报销',
        version: 1
      }
    ];
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(workflows), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );

    await expect(workflowApi.listWorkflows()).resolves.toEqual(workflows);
  });

  it('unwraps the workflow list envelope before exposing it to query consumers', async () => {
    const workflows = [
      {
        id: 'workflow-1',
        name: '报销工作流',
        description: '处理报销',
        version: 1
      }
    ];
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: workflows }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );

    await expect(workflowApi.listWorkflows()).resolves.toEqual(workflows);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/workflows'),
      expect.objectContaining({ method: 'GET' })
    );
  });

  it('loads the self-service workflow catalog through its native GET route', async () => {
    const workflows = [
      {
        id: 'workflow-marketplace-1',
        name: '客户反馈分流',
        description: '供集市成员使用',
        version: 2
      }
    ];
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(workflows), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );

    await expect(workflowApi.listSelfWorkflows()).resolves.toEqual(workflows);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/self/v1/workflows'),
      expect.objectContaining({ method: 'GET' })
    );
  });

  it('rejects bootstrap stub payloads instead of handing objects to ProTable', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ handler: 'tenant.workflows.list', status: 'stub' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );

    await expect(workflowApi.listWorkflows()).rejects.toBeInstanceOf(ApiError);
  });

  it('renames workflow metadata without sending a semantic draft', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'workflow-1', name: '客户反馈分流', version: 4 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );

    await workflowApi.renameWorkflow('workflow-1', {
      expectedVersion: 3,
      name: '客户反馈分流'
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe(
      '/api/v1/workflows/rename?workflowId=workflow-1&tenantId=7Qx4mN9pL2aZ'
    );
    expect(logicalMethod(init)).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      expectedVersion: 3,
      name: '客户反馈分流'
    });
  });

  it('imports an external export through the dedicated workflow import endpoint', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: 'imported',
          project: { id: 'workflow-imported', name: 'Imported Workflow', version: 1 },
          diagnosticCodes: [],
          resolutionItems: []
        }),
        { status: 201 }
      )
    );
    const source = {
      kind: 'coze' as const,
      version: 'coze.canvas/v1' as const,
      coze: {
        export: 'eyJub2RlcyI6W10sImVkZ2VzIjpbXX0=',
        scaffold: {} as never
      }
    };

    await workflowApi.importWorkflow({
      name: 'Imported Workflow',
      source
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe('/api/v1/workflows/imports?tenantId=7Qx4mN9pL2aZ');
    expect(logicalMethod(init)).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      name: 'Imported Workflow',
      source
    });
  });
  it('reads every catalog page and passes cancellation to each request', async () => {
    const signal = new AbortController().signal;
    for (const payload of [
      { data: [{ id: 'first', name: 'First', version: 1 }], nextCursor: 'next-page' },
      {
        data: [{ id: 'last', name: 'Last', version: 1, releaseStatus: 'revoked' }],
        nextCursor: null
      }
    ])
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(payload), { status: 200 }));
    expect((await workflowApi.listSelfWorkflows(signal)).map((item) => item.id)).toEqual([
      'first',
      'last'
    ]);
    expect(logicalPath(fetchMock.mock.calls[1]![0])).toContain('cursor=next-page');
    expect(fetchMock.mock.calls[1]![1]).toMatchObject({ signal: expect.any(AbortSignal) });
  });

  it('rejects repeated pagination cursors instead of returning a partial catalog', async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify({ data: [], nextCursor: 'repeated' }), { status: 200 })
    );
    await expect(workflowApi.listSelfWorkflows()).rejects.toMatchObject({ status: 502 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not turn a later-page authorization failure into a completed partial list', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ data: [{ id: 'first', name: 'First', version: 1 }], nextCursor: 'next' }),
        { status: 200 }
      )
    );
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 'forbidden', message: 'Access revoked' } }), {
        status: 403
      })
    );
    await expect(workflowApi.listSelfWorkflows()).rejects.toMatchObject({ status: 403 });
  });
});

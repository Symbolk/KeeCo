import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentLifecycleApi } from '@keeco/plugins/builtin/authoring/client/api/agentLifecycle';
import { type EditorDocument } from '@keeco/shared/api/types/agentLifecycle';
import { setClientApp } from '@keeco/shared/api/clientApp';
import { markSessionAbsent, markSessionPresent } from '@keeco/shared/api/session';
import { setActiveTenantScope } from '@keeco/shared/api/tenantScope';

const fetchMock = vi.fn();

function logicalPath(value: unknown): string {
  const url = new URL(String(value), 'http://localhost');
  url.searchParams.delete('tenantId');
  const path = url.pathname;
  const query = url.searchParams.toString();
  return query ? `${path}?${query}` : path;
}

function logicalMethod(init: RequestInit): string {
  return String(init.method);
}

describe('agentLifecycleApi', () => {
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
  });

  it('reads the canonical agent, draft, and editor resources without a compatibility path', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('[]', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            document: {
              nodeViews: [],
              viewport: { x: 0, y: 0, zoom: 1 },
              collapsedGroupIds: [],
              selectedElementIds: [],
              panel: {
                activePanel: '',
                leftCollapsed: false,
                rightCollapsed: false
              }
            }
          }),
          { status: 200 }
        )
      );

    await agentLifecycleApi.listAgents();
    await agentLifecycleApi.getDraft('project / 1');
    await agentLifecycleApi.getEditorDocument('project / 1');

    expect(fetchMock.mock.calls.map(([url]) => logicalPath(url))).toEqual([
      '/api/v1/agents',
      '/api/v1/agents/draft?agentId=project+%2F+1',
      '/api/v1/agents/draft/editor-document?agentId=project+%2F+1'
    ]);
  });

  it('keeps semantic and layout CAS writes on different endpoints and versions', async () => {
    const document: EditorDocument = {
      nodeViews: [{ nodeId: 'start', x: 72, y: 72, width: 224, height: 104 }],
      viewport: { x: 24, y: 40, zoom: 1 },
      collapsedGroupIds: [],
      selectedElementIds: ['start'],
      panel: {
        activePanel: 'node',
        leftCollapsed: false,
        rightCollapsed: false
      }
    };
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 200 }));

    await agentLifecycleApi.updateEditorDocument('project-1', {
      expectedVersion: 7,
      document
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe('/api/v1/agents/draft/editor-document/update?agentId=project-1');
    expect(logicalMethod(init)).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      expectedVersion: 7,
      document
    });
    expect(JSON.stringify(init.body)).not.toContain('spec');
  });

  it('normalizes legacy null editor collections before exposing the document', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 'editor-1',
          agentId: 'project-1',
          draftId: 'draft-1',
          document: {
            nodeViews: [],
            viewport: { x: 0, y: 0, zoom: 1 },
            collapsedGroupIds: null,
            selectedElementIds: null,
            panel: {
              activePanel: '',
              leftCollapsed: false,
              rightCollapsed: false
            }
          },
          viewDigest: `sha256:${'2'.repeat(64)}`,
          viewVersion: 1
        }),
        { status: 200 }
      )
    );

    const editor = await agentLifecycleApi.getEditorDocument('project-1');

    expect(editor.document.collapsedGroupIds).toEqual([]);
    expect(editor.document.selectedElementIds).toEqual([]);
  });

  it('starts every source through the single construction-runs write', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 'run-1',
          agentId: 'project-1',
          status: 'accepted',
          diagnosticCodes: [],
          resolutionItems: [],
          version: 1
        }),
        { status: 202 }
      )
    );

    await agentLifecycleApi.startConstruction('project-1', {
      expectedDraftVersion: 4,
      idempotencyKey: 'construction-1',
      source: { kind: 'native', version: 'native/v1', native: {} }
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe('/api/v1/agents/construction-runs?agentId=project-1');
    expect(logicalMethod(init)).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      expectedDraftVersion: 4,
      idempotencyKey: 'construction-1',
      source: { kind: 'native', version: 'native/v1', native: {} }
    });
  });

  it('lists Git constructions for workspace recovery', async () => {
    fetchMock.mockResolvedValueOnce(new Response('[]', { status: 200 }));

    await agentLifecycleApi.listConstructions('agent / 1', 'git', 1);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe(
      '/api/v1/agents/construction-runs/list?limit=1&sourceKind=git&agentId=agent+%2F+1'
    );
    expect(logicalMethod(init)).toBe('POST');
  });

  it('runs build environment diagnostics through the tenant backend', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ healthy: true, chunks: [] }), { status: 200 })
    );

    await agentLifecycleApi.diagnoseBuildEnvironment();

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe('/api/v1/build-environment/diagnostics');
    expect(logicalMethod(init)).toBe('POST');
  });

  it('pins candidate plugin providers before validation', async () => {
    fetchMock.mockResolvedValueOnce(new Response('[]', { status: 201 }));

    await agentLifecycleApi.resolveCandidatePlugins('project / 1', 'candidate / 1', [
      {
        bindingId: 'plugin-memory',
        providerRevisionId: 'capprov-tl-memory-v1'
      }
    ]);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe(
      '/api/v1/agents/candidates/plugin-resolutions?agentId=project+%2F+1&candidateId=candidate+%2F+1'
    );
    expect(logicalMethod(init)).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      selections: [
        {
          bindingId: 'plugin-memory',
          providerRevisionId: 'capprov-tl-memory-v1'
        }
      ]
    });
  });

  it('resolves and reads the server-owned candidate configuration closure', async () => {
    const body = JSON.stringify({
      id: 'configuration-1',
      agentId: 'project / 1',
      candidateId: 'candidate / 1',
      dependencies: [],
      models: [],
      capabilities: [],
      tools: []
    });
    fetchMock
      .mockResolvedValueOnce(new Response(body, { status: 201 }))
      .mockResolvedValueOnce(new Response(body, { status: 200 }));

    await agentLifecycleApi.resolveCandidateConfiguration('project / 1', 'candidate / 1');
    await agentLifecycleApi.getCandidateConfiguration('project / 1', 'candidate / 1');

    expect(fetchMock.mock.calls.map(([url]) => logicalPath(url))).toEqual([
      '/api/v1/agents/candidates/configuration-resolution?agentId=project+%2F+1&candidateId=candidate+%2F+1',
      '/api/v1/agents/candidates/configuration-resolution/detail?agentId=project+%2F+1&candidateId=candidate+%2F+1'
    ]);
    expect(logicalMethod((fetchMock.mock.calls[0] as [string, RequestInit])[1])).toBe('POST');
    expect(JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body))).toEqual(
      {}
    );
    expect(logicalMethod((fetchMock.mock.calls[1] as [string, RequestInit])[1])).toBe('POST');
  });
});

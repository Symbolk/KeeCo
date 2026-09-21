import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { markSessionAbsent, markSessionPresent } from './session';
import { setClientApp } from './clientApp';
import { setActiveTenantScope } from './tenantScope';
import { agentLifecycleApi, type EditorDocument } from './agentLifecycle';
import type { SandboxPackageManifest } from './types';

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

  it('uploads Docker archives as authenticated multipart data without forcing JSON headers', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ data: {} }), { status: 200 }));
    const archive = new File(['archive'], 'agent.tar.gz', { type: 'application/gzip' });

    await agentLifecycleApi.inspectRuntimePackageImageArchive(archive);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe('/api/v1/runtime-package-images/archive-inspection');
    expect(logicalMethod(init)).toBe('POST');
    expect(init.body).toBeInstanceOf(FormData);
    expect(new Headers(init.headers).has('Content-Type')).toBe(false);
  });

  it('compiles one runtime package definition into deployment previews', async () => {
    const manifest = { kind: 'AgentRuntimePackage' } as SandboxPackageManifest;
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: {
            digest: `sha256:${'a'.repeat(64)}`,
            compiler: 'cue/v1',
            outputs: [],
            compatibility: []
          }
        }),
        { status: 200 }
      )
    );

    await agentLifecycleApi.compileRuntimePackageDraft('agent / 1', manifest);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe(
      '/api/v1/agents/runtime-package-draft/compilation?agentId=agent+%2F+1'
    );
    expect(logicalMethod(init)).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ manifest });
  });

  it('looks up text config files inside an OCI image', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ data: [{ path: '/app/config.yaml', content: 'url: demo\n' }] }),
        { status: 200 }
      )
    );
    await agentLifecycleApi.lookupRuntimePackageImageFiles(
      'agent / 1',
      'demo@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'config.yaml',
      'local'
    );
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe(
      '/api/v1/agents/runtime-package-draft/image-files?agentId=agent+%2F+1'
    );
    expect(JSON.parse(String(init.body))).toEqual({
      imageReference:
        'demo@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      query: 'config.yaml',
      source: 'local'
    });
  });

  it('lists image file metadata without downloading contents', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          directory: '/app',
          data: [
            {
              path: '/app/config.yaml',
              name: 'config.yaml',
              kind: 'file',
              sizeBytes: 128,
              editable: true
            }
          ],
          truncated: false
        }),
        { status: 200 }
      )
    );
    const inventory = await agentLifecycleApi.listRuntimePackageImageFiles(
      'agent / 1',
      'demo@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      '/app',
      'local'
    );
    expect(inventory).toEqual({
      directory: '/app',
      entries: [
        {
          path: '/app/config.yaml',
          name: 'config.yaml',
          kind: 'file',
          sizeBytes: 128,
          editable: true
        }
      ],
      truncated: false
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe(
      '/api/v1/agents/runtime-package-draft/image-file-inventory?agentId=agent+%2F+1'
    );
    expect(JSON.parse(String(init.body))).toEqual({
      imageReference:
        'demo@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      directory: '/app',
      source: 'local'
    });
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

  it('forwards the saved runtime package digest with an OCI construction', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 'run-oci',
          agentId: 'agent-oci',
          status: 'accepted',
          diagnosticCodes: [],
          resolutionItems: [],
          version: 1
        }),
        { status: 202 }
      )
    );

    const digest = `sha256:${'a'.repeat(64)}`;
    await agentLifecycleApi.startConstruction('agent-oci', {
      expectedDraftVersion: 1,
      idempotencyKey: 'construction-oci',
      source: {
        kind: 'oci',
        version: 'oci/v1',
        oci: {
          reference: `registry.example.com/team/agent@${digest}`,
          acquisition: 'registry',
          manifestDraftDigest: digest
        }
      }
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body)).source.oci.manifestDraftDigest).toBe(digest);
  });

  it('lists OCI constructions for workspace recovery', async () => {
    fetchMock.mockResolvedValueOnce(new Response('[]', { status: 200 }));

    await agentLifecycleApi.listConstructions('agent / 1', 'oci', 1);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe(
      '/api/v1/agents/construction-runs/list?limit=1&sourceKind=oci&agentId=agent+%2F+1'
    );
    expect(logicalMethod(init)).toBe('POST');
  });

  it('reads OCI Studio stage authority from the dedicated snapshot', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ agentId: 'agent / 1', version: `sha256:${'a'.repeat(64)}`, stages: [] }),
        {
          status: 200
        }
      )
    );

    await agentLifecycleApi.getOCIStudioSnapshot('agent / 1');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(logicalPath(url)).toBe('/api/v1/agents/oci-studio-snapshot?agentId=agent+%2F+1');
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

  it('compiles and triggers debug runtime revisions through Stage D endpoints', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'debug-rev-1',
            agentId: 'project-1',
            agentAuthoringSnapshotId: 'snap-1',
            behaviorDigest: `sha256:${'3'.repeat(64)}`,
            revisionDigest: `sha256:${'4'.repeat(64)}`,
            expiresAt: '2026-07-30T12:00:00Z'
          }),
          { status: 201 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            executionId: 'exec-1',
            agentDebugRuntimeRevisionId: 'debug-rev-1',
            runtimeRevisionDigest: `sha256:${'5'.repeat(64)}`,
            workflowPlanDigest: `sha256:${'6'.repeat(64)}`,
            created: true
          }),
          { status: 202 }
        )
      );

    await agentLifecycleApi.compileAgentDebugRuntimeRevision('project-1', 'snap-1', {
      candidateId: 'candidate-1',
      providerMode: 'real',
      ttlSeconds: 7200
    });
    await agentLifecycleApi.triggerAgentDebugRuntimeExecution('project-1', 'debug-rev-1', {
      kind: 'manual',
      deliveryKey: 'delivery-1',
      payload: { question: '你好' }
    });

    expect(fetchMock.mock.calls.map(([url]) => logicalPath(url))).toEqual([
      '/api/v1/agents/debug-snapshots/runtime-revisions?agentId=project-1&agentAuthoringSnapshotId=snap-1',
      '/api/v1/agents/debug-runtime-revisions/executions?agentId=project-1&agentDebugRuntimeRevisionId=debug-rev-1'
    ]);
    expect(JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body))).toEqual({
      candidateId: 'candidate-1',
      providerMode: 'real',
      ttlSeconds: 7200
    });
    expect(JSON.parse(String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body))).toEqual({
      kind: 'manual',
      deliveryKey: 'delivery-1',
      payload: { question: '你好' }
    });
  });
});

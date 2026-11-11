import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type {
  AvailableAgentGrant,
  AgentExecutionResultView,
  AgentExecutionView,
  AgentLaunchResult
} from '@keeco/shared/api';

const grant: AvailableAgentGrant = {
  grant: {
    grantId: 'grant-1',
    tenantId: 'tenant-1',
    agentId: 'agent-1',
    currentReleaseId: 'release-1',
    ownerUserId: 'user-1',
    displayName: 'TL-Claw',
    status: 'enabled',
    visibility: { scope: 'tenant', userIds: [] },
    pinned: false,
    grantedAt: '2026-08-04T00:00:00Z',
    createdAt: '2026-08-04T00:00:00Z',
    updatedAt: '2026-08-04T00:00:00Z'
  },
  release: {
    releaseId: 'release-1',
    agentId: 'agent-1',
    revisionId: 'rev-1',
    revisionDigest: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    key: 'tl-claw',
    name: 'TL-Claw Workspace',
    description: '',
    tags: [],
    channel: 'stable',
    plugins: [],
    surfaces: [
      {
        id: 'workspace',
        kind: 'workspace',
        title: 'TL-Claw Workspace',
        serviceName: 'ui',
        path: '/'
      }
    ],
    sandbox: true,
    status: 'published',
    publishedAt: '2026-08-04T00:00:00Z'
  }
};

const launchResult: AgentLaunchResult = {
  requestId: 'req-1',
  agentId: 'agent-1',
  installationId: 'grant-1',
  targetId: 'grant-1',
  targetKind: 'installation',
  launchMode: 'internal_route',
  targetUrl: '/agent-runtime',
  routePath: '/agent-runtime',
  status: 'ready',
  context: {
    targetKind: 'installation',
    installationId: 'grant-1',
    agentId: 'agent-1',
    environmentId: 'env-1',
    deploymentRevisionId: 'dep-1',
    deploymentRevisionDigest:
      'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
    runtimeRevisionId: 'runtime-revision-1',
    runtimeRevisionDigest:
      'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    executionMode: 'sandbox',
    runtimeSessionId: 'runtime-session-1',
    conversationId: 'installation:grant-1',
    triggerId: 'launch',
    triggerKind: 'manual'
  }
};

const succeededExecution: AgentExecutionView = {
  id: 'execution-1',
  tenantId: 'tenant-1',
  agentId: 'agent-1',
  runtimeRevisionId: 'runtime-revision-1',
  runtimeAuthority: 'production',
  runtimeRevisionDigest: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  agentPlanDigest: 'sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
  triggerId: 'launch',
  triggerKind: 'manual',
  runtimeSessionId: 'runtime-session-1',
  conversationId: 'installation:grant-1',
  status: 'succeeded',
  deadline: '2026-08-04T00:10:00Z',
  failureCode: '',
  attemptCount: 1,
  maxAttempts: 3,
  version: 2,
  createdAt: '2026-08-04T00:00:00Z',
  updatedAt: '2026-08-04T00:00:02Z'
};

const executionResult: AgentExecutionResultView = {
  executionId: 'execution-1',
  payload: {
    sandboxId: 'AbCdEfGhIjKl',
    serviceName: 'ui',
    ready: true,
    routes: [{ serviceName: 'ui', state: 'active' }]
  }
};

const hooks = vi.hoisted(() => ({
  launchMutate: vi.fn(async () => launchResult),
  triggerMutate: vi.fn(async () => succeededExecution),
  execution: undefined as AgentExecutionView | undefined,
  result: undefined as AgentExecutionResultView | undefined,
  launchData: undefined as AgentLaunchResult | undefined,
  launchError: null as Error | null,
  triggerError: null as Error | null
}));

vi.mock('@keeco/shared/hooks', () => ({
  useLaunchAgent: () => ({
    mutateAsync: hooks.launchMutate,
    data: hooks.launchData,
    error: hooks.launchError,
    isPending: false,
    isError: Boolean(hooks.launchError)
  }),
  useTriggerAgentExecution: () => ({
    mutateAsync: hooks.triggerMutate,
    data: hooks.execution,
    error: hooks.triggerError,
    isPending: false,
    isError: Boolean(hooks.triggerError)
  }),
  useAgentExecution: () => ({
    data: hooks.execution,
    error: null,
    refetch: vi.fn()
  }),
  useAgentExecutionResult: () => ({
    data: hooks.result,
    error: null,
    refetch: vi.fn()
  }),
  useCancelAgentExecution: () => ({
    mutateAsync: vi.fn(),
    error: null,
    isPending: false
  })
}));
vi.mock('@keeco/plugins/builtin/agents/client/hooks/catalog', () => ({
  useLaunchAgent: () => ({
    mutateAsync: hooks.launchMutate,
    data: hooks.launchData,
    error: hooks.launchError,
    isPending: false,
    isError: Boolean(hooks.launchError)
  }),
  useTriggerAgentExecution: () => ({
    mutateAsync: hooks.triggerMutate,
    data: hooks.execution,
    error: hooks.triggerError,
    isPending: false,
    isError: Boolean(hooks.triggerError)
  }),
  useAgentExecution: () => ({
    data: hooks.execution,
    error: null,
    refetch: vi.fn()
  }),
  useAgentExecutionResult: () => ({
    data: hooks.result,
    error: null,
    refetch: vi.fn()
  }),
  useCancelAgentExecution: () => ({
    mutateAsync: vi.fn(),
    error: null,
    isPending: false
  })
}));
vi.mock('@keeco/plugins/builtin/sessions/client/hooks/executions', () => ({
  useLaunchAgent: () => ({
    mutateAsync: hooks.launchMutate,
    data: hooks.launchData,
    error: hooks.launchError,
    isPending: false,
    isError: Boolean(hooks.launchError)
  }),
  useTriggerAgentExecution: () => ({
    mutateAsync: hooks.triggerMutate,
    data: hooks.execution,
    error: hooks.triggerError,
    isPending: false,
    isError: Boolean(hooks.triggerError)
  }),
  useAgentExecution: () => ({
    data: hooks.execution,
    error: null,
    refetch: vi.fn()
  }),
  useAgentExecutionResult: () => ({
    data: hooks.result,
    error: null,
    refetch: vi.fn()
  }),
  useCancelAgentExecution: () => ({
    mutateAsync: vi.fn(),
    error: null,
    isPending: false
  })
}));

import { SandboxRuntimeWorkspacePanel } from './SandboxRuntimeWorkspacePanel';

describe('SandboxRuntimeWorkspacePanel', () => {
  afterEach(() => {
    cleanup();
    hooks.launchMutate.mockClear();
    hooks.triggerMutate.mockClear();
    hooks.execution = undefined;
    hooks.result = undefined;
    hooks.launchData = undefined;
    hooks.launchError = null;
    hooks.triggerError = null;
  });

  it('launches grant then embeds ServiceRoute iframe after ArtifactExecution succeeds', async () => {
    hooks.launchMutate.mockImplementation(async () => {
      hooks.launchData = launchResult;
      return launchResult;
    });
    hooks.triggerMutate.mockImplementation(async () => {
      hooks.execution = succeededExecution;
      hooks.result = executionResult;
      return succeededExecution;
    });

    const { rerender } = render(<SandboxRuntimeWorkspacePanel grant={grant} />);
    fireEvent.click(screen.getByRole('button', { name: '启动工作区' }));

    await waitFor(() => {
      expect(hooks.launchMutate).toHaveBeenCalledWith('grant-1');
      expect(hooks.triggerMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          runtimeSessionId: 'runtime-session-1',
          triggerId: 'launch',
          kind: 'manual',
          payload: {}
        })
      );
    });

    rerender(<SandboxRuntimeWorkspacePanel grant={grant} />);

    expect(await screen.findByTitle('TL-Claw Workspace')).toBeTruthy();
    const frame = screen.getByTitle('TL-Claw Workspace');
    expect(frame.getAttribute('src')).toBe(
      '/api/self/v1/workspace/sandboxes/AbCdEfGhIjKl/services/ui'
    );
  });
});

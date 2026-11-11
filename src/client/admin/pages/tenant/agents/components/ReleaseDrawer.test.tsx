import { assetLocalization } from '@keeco/contracts';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { formatFullDateTime } from '@keeco/shared/domain';
import { ReleaseDrawer } from './ReleaseDrawer';

const createRelease = { isPending: false, mutateAsync: vi.fn() };

const revisionFixtures = [
  {
    id: 'revision-1',
    agentId: 'project-1',
    candidateId: 'candidate-1',
    decisionId: 'decision-1',
    behaviorDigest: `sha256:${'a'.repeat(64)}`,
    createdBy: 'operator-1',
    createdAt: '2026-07-28T09:00:00Z'
  },
  {
    id: 'revision-2',
    agentId: 'project-1',
    candidateId: 'candidate-2',
    decisionId: 'decision-2',
    behaviorDigest: `sha256:${'b'.repeat(64)}`,
    createdBy: 'operator-1',
    createdAt: '2026-07-29T09:00:00Z'
  }
];

const revisionsQuery = {
  data: revisionFixtures,
  isLoading: false,
  error: null,
  refetch: vi.fn()
};

vi.mock('@keeco/shared/hooks', () => ({
  useAgentReleases: () => ({
    data: [
      {
        id: 'release-1',
        releaseNotes: '正式发布记录',
        createdAt: '2026-08-01T09:13:00Z',
        channel: 'stable',
        revisionDigest: 'digest',
        rolloutConstraints: []
      }
    ],
    isLoading: false,
    error: null,
    refetch: vi.fn()
  }),
  useAgentRevisions: () => revisionsQuery,
  useCreateAgentRelease: () => createRelease
}));
vi.mock('@keeco/plugins/builtin/authoring/client/hooks/agentLifecycle', () => ({
  useAgentReleases: () => ({
    data: [
      {
        id: 'release-1',
        releaseNotes: '正式发布记录',
        createdAt: '2026-08-01T09:13:00Z',
        channel: 'stable',
        revisionDigest: 'digest',
        rolloutConstraints: []
      }
    ],
    isLoading: false,
    error: null,
    refetch: vi.fn()
  }),
  useAgentRevisions: () => revisionsQuery,
  useCreateAgentRelease: () => createRelease
}));

beforeAll(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class ResizeObserverMock {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
  });
});

afterEach(() => {
  cleanup();
  revisionsQuery.data = revisionFixtures;
  vi.clearAllMocks();
});

function renderDrawer(onPrepareVersion = vi.fn()) {
  render(
    <AntApp>
      <ReleaseDrawer
        open
        agentId="project-1"
        onClose={vi.fn()}
        onPrepareVersion={onPrepareVersion}
      />
    </AntApp>
  );
  return onPrepareVersion;
}

describe('ReleaseDrawer', () => {
  it('selects the latest publishable version by default and uses product language', async () => {
    renderDrawer();

    expect(screen.queryByPlaceholderText('revision-...')).toBeNull();
    expect(screen.queryByText(/AgentRevision|AdmissionDecision|DebugSnapshot|AaaS/)).toBeNull();
    expect(await screen.findByText(/最新版本/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('更新说明 · 标准字段'), {
      target: { value: '改进问答工作流' }
    });
    fireEvent.click(screen.getByRole('button', { name: '确认发布' }));

    await waitFor(() => {
      expect(createRelease.mutateAsync).toHaveBeenCalledTimes(1);
    });
    expect(() => assetLocalization(createRelease.mutateAsync.mock.calls[0][0].body)).not.toThrow();
    expect(createRelease.mutateAsync.mock.calls[0][0]).toMatchObject({
      agentId: 'project-1',
      body: {
        revisionId: 'revision-2',
        channel: 'stable',
        releaseNotes: '改进问答工作流'
      }
    });
  });

  it('lets the user publish an earlier checked version through a clear release mode', async () => {
    renderDrawer();

    fireEvent.mouseDown(screen.getByRole('combobox', { name: '发布版本' }));
    fireEvent.click(await screen.findByTitle(/revision-1/));
    fireEvent.click(screen.getByRole('radio', { name: '灰度发布' }));
    fireEvent.change(screen.getByLabelText('更新说明 · 标准字段'), {
      target: { value: '小范围验证历史版本' }
    });
    fireEvent.click(screen.getByRole('button', { name: '确认发布' }));

    await waitFor(() => {
      expect(createRelease.mutateAsync).toHaveBeenCalledTimes(1);
    });
    expect(() => assetLocalization(createRelease.mutateAsync.mock.calls[0][0].body)).not.toThrow();
    expect(createRelease.mutateAsync.mock.calls[0][0]).toMatchObject({
      agentId: 'project-1',
      body: {
        revisionId: 'revision-1',
        channel: 'canary',
        releaseNotes: '小范围验证历史版本'
      }
    });
  });

  it('displays the correct product title for agent releases', async () => {
    renderDrawer();

    expect(await screen.findByText('发布智能体')).toBeTruthy();
    const time = screen.getByText('发布时间：').querySelector('time');
    expect(time?.dateTime).toBe('2026-08-01T09:13:00Z');
    expect(time?.textContent).toBe(formatFullDateTime('2026-08-01T09:13:00Z'));
    expect(screen.queryByText('发布工作流')).toBeNull();
  });

  it('offers a direct next step when no publishable version exists', () => {
    revisionsQuery.data = [];
    const onPrepareVersion = renderDrawer();

    expect(screen.getByText('还没有可以发布的版本')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '生成可发布版本' }));
    expect(onPrepareVersion).toHaveBeenCalledTimes(1);
  });
});

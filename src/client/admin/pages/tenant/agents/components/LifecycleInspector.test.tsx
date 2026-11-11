import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LifecycleDeploymentPanel, LifecycleEvidencePanel } from './LifecycleInspector';

const evidenceQuery = {
  data: [
    {
      id: 'evidence-1',
      agentId: 'agent-1',
      candidateId: 'version-1',
      candidateDigest: `sha256:${'a'.repeat(64)}`,
      suite: '基础问答',
      executor: '平台验证器',
      environmentFingerprint: `sha256:${'b'.repeat(64)}`,
      policyRevision: 'policy-1',
      result: 'passed' as const,
      payloadDigest: `sha256:${'c'.repeat(64)}`,
      evidenceDigest: `sha256:${'d'.repeat(64)}`,
      reasonCodes: [],
      findings: [],
      createdBy: 'operator-1',
      createdAt: '2026-07-30T08:00:00Z'
    }
  ],
  isLoading: false,
  error: null,
  refetch: vi.fn()
};

const admissionQuery = {
  data: {
    candidateId: 'version-1',
    candidateDigest: `sha256:${'a'.repeat(64)}`,
    requiredSuites: ['基础问答'],
    requirements: [],
    selectedEvidence: evidenceQuery.data,
    activeWaivers: [],
    missingSuites: [],
    reasonCodes: [],
    admissible: true,
    evidenceSetDigest: `sha256:${'e'.repeat(64)}`,
    waiverSetDigest: `sha256:${'f'.repeat(64)}`
  },
  error: null,
  refetch: vi.fn()
};

const revisionsQuery = {
  data: [
    {
      id: 'version-1',
      agentId: 'agent-1',
      candidateId: 'candidate-1',
      decisionId: 'decision-1',
      behaviorDigest: `sha256:${'a'.repeat(64)}`,
      createdBy: 'operator-1',
      createdAt: '2026-07-30T08:00:00Z'
    }
  ],
  isLoading: false,
  error: null,
  refetch: vi.fn()
};

const releasesQuery = {
  data: [
    {
      id: 'release-1',
      agentId: 'agent-1',
      revisionId: 'version-1',
      revisionDigest: `sha256:${'a'.repeat(64)}`,
      channel: 'stable' as const,
      releaseNotes: '首次发布',
      rolloutConstraints: []
    }
  ],
  isLoading: false,
  error: null,
  refetch: vi.fn()
};

const requestAdmission = vi.fn();

vi.mock('@keeco/shared/hooks', () => ({
  useAgentEvidence: () => evidenceQuery,
  useAgentAdmissionStatus: () => admissionQuery,
  useStartAgentValidation: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useRequestAgentAdmission: () => ({ isPending: false, mutateAsync: requestAdmission }),
  useAgentRevisions: () => revisionsQuery,
  useAgentReleases: () => releasesQuery
}));
vi.mock('@keeco/plugins/builtin/authoring/client/hooks/agentLifecycle', () => ({
  useAgentEvidence: () => evidenceQuery,
  useAgentAdmissionStatus: () => admissionQuery,
  useStartAgentValidation: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useRequestAgentAdmission: () => ({ isPending: false, mutateAsync: requestAdmission }),
  useAgentRevisions: () => revisionsQuery,
  useAgentReleases: () => releasesQuery
}));

beforeAll(() => {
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
  vi.clearAllMocks();
});

describe('LifecycleInspector', () => {
  it('shows validation and release readiness in user-facing language', () => {
    render(
      <AntApp>
        <LifecycleEvidencePanel
          agentId="agent-1"
          candidateId="version-1"
          constructionStatus="candidate_ready"
          onOpenSource={vi.fn()}
        />
      </AntApp>
    );

    expect(screen.getByText('待发布版本')).toBeTruthy();
    expect(screen.getByText('等待验证')).toBeTruthy();
    expect(screen.getByRole('button', { name: /运行验证/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /确认可发布/ })).toBeTruthy();
    expect(screen.getByText('已通过')).toBeTruthy();
    expect(screen.queryByText(/Candidate|AgentRevision|ADMITTED/)).toBeNull();
  });

  it('labels publishable versions and release channels without lifecycle jargon', () => {
    render(
      <LifecycleDeploymentPanel
        agentId="agent-1"
        onOpenRelease={vi.fn()}
        onOpenDistribution={vi.fn()}
      />
    );

    expect(screen.getByText('可发布版本')).toBeTruthy();
    expect(screen.getByText('发布记录')).toBeTruthy();
    expect(screen.getByText('正式')).toBeTruthy();
    expect(screen.getByText('版本校验码')).toBeTruthy();
    expect(screen.getByRole('button', { name: /发布版本/ })).toBeTruthy();
    expect(screen.queryByText(/Revision|Release|ADMITTED|已准入/)).toBeNull();
  });

  it('continues to release after the platform confirms the version is publishable', async () => {
    const onOpenRelease = vi.fn();
    requestAdmission.mockResolvedValue({
      decision: { outcome: 'approved' },
      revision: { id: 'version-1' }
    });
    render(
      <AntApp>
        <LifecycleEvidencePanel
          agentId="agent-1"
          candidateId="version-1"
          constructionStatus="succeeded"
          onOpenSource={vi.fn()}
          onOpenRelease={onOpenRelease}
        />
      </AntApp>
    );

    fireEvent.click(screen.getByRole('button', { name: /确认可发布/ }));

    await waitFor(() => expect(onOpenRelease).toHaveBeenCalledTimes(1));
  });
});

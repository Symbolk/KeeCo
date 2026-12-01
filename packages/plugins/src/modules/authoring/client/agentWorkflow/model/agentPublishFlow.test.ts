// WRITTEN, NOT RUN (未运行) — executed in the unified K07/F08 verification.
import { describe, expect, it, vi } from 'vitest';
import {
  AgentPublishFlowError,
  buildPublishPluginProviderSelections,
  executeAgentPersonalUseFlow,
  executeAgentPublishFlow,
  type AgentPublishFlowClient
} from './agentPublishFlow';

function createClient(overrides: Partial<AgentPublishFlowClient> = {}): AgentPublishFlowClient {
  return {
    listRevisions: vi.fn().mockResolvedValue([]),
    startConstruction: vi.fn().mockResolvedValue({
      id: 'construction-1',
      agentId: 'agent-1',
      status: 'accepted',
      diagnosticCodes: [],
      resolutionItems: [],
      version: 1
    }),
    getConstruction: vi.fn().mockResolvedValue({
      id: 'construction-1',
      agentId: 'agent-1',
      status: 'succeeded',
      candidateId: 'candidate-1',
      diagnosticCodes: [],
      resolutionItems: [],
      version: 8
    }),
    resolveCandidatePlugins: vi.fn().mockResolvedValue([]),
    startValidation: vi.fn().mockResolvedValue([]),
    requestAdmission: vi.fn().mockResolvedValue({
      decision: {
        id: 'decision-1',
        agentId: 'agent-1',
        candidateId: 'candidate-1',
        candidateDigest: `sha256:${'a'.repeat(64)}`,
        evidenceSetDigest: `sha256:${'b'.repeat(64)}`,
        waiverSetDigest: `sha256:${'c'.repeat(64)}`,
        policyRevision: 'policy-1',
        outcome: 'approved',
        reasonCodes: [],
        decisionDigest: `sha256:${'d'.repeat(64)}`,
        createdBy: 'operator-1',
        createdAt: '2026-08-01T00:00:00Z'
      },
      revision: {
        id: 'revision-1',
        agentId: 'agent-1',
        candidateId: 'candidate-1',
        decisionId: 'decision-1',
        spec: {} as never,
        behaviorDigest: `sha256:${'e'.repeat(64)}`
      }
    }),
    createRelease: vi.fn().mockResolvedValue({
      id: 'release-1',
      agentId: 'agent-1',
      revisionId: 'revision-1',
      revisionDigest: `sha256:${'e'.repeat(64)}`,
      channel: 'stable',
      releaseNotes: '更新办公问答规则',
      rolloutConstraints: []
    }),
    ...overrides
  };
}

describe('executeAgentPublishFlow', () => {
  it('turns the current saved draft into one admitted stable release', async () => {
    const client = createClient();
    const progress = vi.fn();
    const onConstructionRun = vi.fn();
    const idempotencyKeys = ['construction-key', 'release-key'];

    const release = await executeAgentPublishFlow({
      client,
      agentId: 'agent-1',
      draftVersion: 7,
      digest: `sha256:${'e'.repeat(64)}`,
      releaseNotes: ' 更新办公问答规则 ',
      pluginProviderSelections: [
        {
          bindingId: 'plugin-memory',
          package: {
            installationHandle: 'platform-memory',
            projectionDigest: `sha256:${'1'.repeat(64)}`,
            componentKey: 'memory',
            definitionRevisionDigest: `sha256:${'2'.repeat(64)}`
          }
        }
      ],
      idempotencyKey: () => idempotencyKeys.shift() ?? 'unexpected-key',
      wait: vi.fn().mockResolvedValue(undefined),
      onProgress: progress,
      onConstructionRun
    });

    expect(client.startConstruction).toHaveBeenCalledWith('agent-1', {
      expectedDraftVersion: 7,
      idempotencyKey: 'construction-key',
      source: { kind: 'native', version: 'native/v1', native: {} }
    });
    expect(client.resolveCandidatePlugins).toHaveBeenCalledWith('agent-1', 'candidate-1', [
      {
        bindingId: 'plugin-memory',
        package: {
          installationHandle: 'platform-memory',
          projectionDigest: `sha256:${'1'.repeat(64)}`,
          componentKey: 'memory',
          definitionRevisionDigest: `sha256:${'2'.repeat(64)}`
        }
      }
    ]);
    expect(client.startValidation).toHaveBeenCalledWith('agent-1', 'candidate-1');
    expect(vi.mocked(client.resolveCandidatePlugins).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(client.startValidation).mock.invocationCallOrder[0] ?? Infinity
    );
    expect(client.requestAdmission).toHaveBeenCalledWith('agent-1', 'candidate-1');
    expect(client.createRelease).toHaveBeenCalledWith('agent-1', {
      revisionId: 'revision-1',
      channel: 'stable',
      releaseNotes: '更新办公问答规则',
      rolloutConstraints: [],
      idempotencyKey: 'release-key'
    });
    expect(progress.mock.calls.map(([value]) => value.stage)).toEqual([
      'preparing',
      'validating',
      'publishing'
    ]);
    expect(onConstructionRun).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'succeeded', candidateId: 'candidate-1' })
    );
    expect(release.id).toBe('release-1');
  });

  it('refreshes immutable workflow and plugin bindings even when the AgentSpec digest is unchanged', async () => {
    const client = createClient({
      listRevisions: vi.fn().mockResolvedValue([
        {
          id: 'revision-existing',
          agentId: 'agent-1',
          candidateId: 'candidate-existing',
          decisionId: 'decision-existing',
          behaviorDigest: `sha256:${'e'.repeat(64)}`,
          createdBy: 'operator-1',
          createdAt: '2026-08-01T00:00:00Z'
        }
      ])
    });

    await executeAgentPublishFlow({
      client,
      agentId: 'agent-1',
      draftVersion: 7,
      digest: `sha256:${'e'.repeat(64)}`,
      releaseNotes: '',
      publicationTarget: 'enterprise',
      idempotencyKey: () => 'release-key',
      wait: vi.fn().mockResolvedValue(undefined)
    });

    expect(client.startConstruction).toHaveBeenCalledOnce();
    expect(client.resolveCandidatePlugins).toHaveBeenCalledWith('agent-1', 'candidate-1', []);
    expect(client.startValidation).toHaveBeenCalledWith('agent-1', 'candidate-1');
    expect(client.requestAdmission).toHaveBeenCalledWith('agent-1', 'candidate-1');
    expect(client.createRelease).toHaveBeenCalledWith(
      'agent-1',
      expect.objectContaining({
        revisionId: 'revision-1',
        channel: 'stable',
        publicationTarget: 'enterprise'
      })
    );
  });

  it('stops before release when the platform denies admission', async () => {
    const client = createClient({
      startValidation: vi.fn().mockResolvedValue([
        {
          result: 'failed',
          findings: [{ message: '请为当前智能体选择可用的模型。' }]
        }
      ]),
      requestAdmission: vi.fn().mockResolvedValue({
        decision: {
          id: 'decision-denied',
          agentId: 'agent-1',
          candidateId: 'candidate-1',
          candidateDigest: `sha256:${'a'.repeat(64)}`,
          evidenceSetDigest: `sha256:${'b'.repeat(64)}`,
          waiverSetDigest: `sha256:${'c'.repeat(64)}`,
          policyRevision: 'policy-1',
          outcome: 'denied',
          reasonCodes: ['required_suite_failed'],
          decisionDigest: `sha256:${'d'.repeat(64)}`,
          createdBy: 'operator-1',
          createdAt: '2026-08-01T00:00:00Z'
        }
      })
    });

    await expect(
      executeAgentPublishFlow({
        client,
        agentId: 'agent-1',
        draftVersion: 7,
        digest: `sha256:${'e'.repeat(64)}`,
        releaseNotes: '',
        idempotencyKey: () => 'publish-key',
        wait: vi.fn().mockResolvedValue(undefined)
      })
    ).rejects.toEqual(
      expect.objectContaining<Partial<AgentPublishFlowError>>({
        code: 'admission_denied',
        message: '请为当前智能体选择可用的模型。'
      })
    );
    expect(client.createRelease).not.toHaveBeenCalled();
  });

  it('constructs a Git source onto the requested channel and rollout constraints', async () => {
    const client = createClient();
    const source = {
      kind: 'git' as const,
      version: 'git/v2' as const,
      git: { repositoryUrl: 'https://example.com/team/agent.git', commitSha: 'a'.repeat(40) }
    };

    await executeAgentPublishFlow({
      client,
      agentId: 'agent-1',
      draftVersion: 7,
      digest: `sha256:${'e'.repeat(64)}`,
      releaseNotes: '源码发布',
      channel: 'beta',
      rolloutConstraints: ['deployment-target=docker', 'sandbox-provider=docker'],
      source,
      idempotencyKey: () => 'git-key',
      wait: vi.fn().mockResolvedValue(undefined)
    });

    expect(client.startConstruction).toHaveBeenCalledWith(
      'agent-1',
      expect.objectContaining({ source })
    );
    expect(client.createRelease).toHaveBeenCalledWith(
      'agent-1',
      expect.objectContaining({
        channel: 'beta',
        rolloutConstraints: ['deployment-target=docker', 'sandbox-provider=docker']
      })
    );
  });

  it('reconstructs a Git source when the imported source needs rebuilding', async () => {
    const client = createClient({
      listRevisions: vi.fn().mockResolvedValue([
        {
          id: 'revision-existing',
          agentId: 'agent-1',
          candidateId: 'candidate-existing',
          decisionId: 'decision-existing',
          behaviorDigest: `sha256:${'e'.repeat(64)}`,
          createdBy: 'operator-1',
          createdAt: '2026-08-01T00:00:00Z'
        }
      ])
    });
    const source = {
      kind: 'git' as const,
      version: 'git/v2' as const,
      git: { repositoryUrl: 'https://example.com/team/agent.git', commitSha: 'a'.repeat(40) }
    };

    await executeAgentPublishFlow({
      client,
      agentId: 'agent-1',
      draftVersion: 7,
      digest: `sha256:${'e'.repeat(64)}`,
      releaseNotes: '启用 WebSocket',
      source,
      idempotencyKey: () => 'publish-key',
      wait: vi.fn().mockResolvedValue(undefined)
    });

    expect(client.startConstruction).toHaveBeenCalledWith(
      'agent-1',
      expect.objectContaining({ source })
    );
    expect(client.createRelease).toHaveBeenCalledWith(
      'agent-1',
      expect.objectContaining({ revisionId: 'revision-1' })
    );
  });
});

describe('executeAgentPersonalUseFlow (T7 用于会话)', () => {
  const activation = {
    release: {
      id: 'personal-release-1',
      agentId: 'agent-1',
      revisionId: 'revision-1',
      revisionDigest: `sha256:${'e'.repeat(64)}`,
      channel: 'stable' as const,
      audience: 'personal' as const,
      releaseNotes: '',
      rolloutConstraints: []
    },
    installation: {
      id: 'installation-1',
      agentId: 'agent-1',
      releaseId: 'personal-release-1',
      status: 'installed' as const,
      version: 1
    }
  };

  it('walks the same admission chain but terminates in a private activation, never a store release', async () => {
    const client = createClient({
      activatePersonalUse: vi.fn().mockResolvedValue(activation)
    });
    const progress = vi.fn();

    const result = await executeAgentPersonalUseFlow({
      client,
      agentId: 'agent-1',
      draftVersion: 7,
      digest: `sha256:${'e'.repeat(64)}`,
      idempotencyKey: () => 'personal-key',
      wait: vi.fn().mockResolvedValue(undefined),
      onProgress: progress
    });

    expect(client.startConstruction).toHaveBeenCalledWith('agent-1', {
      expectedDraftVersion: 7,
      idempotencyKey: 'personal-key',
      source: { kind: 'native', version: 'native/v1', native: {} }
    });
    expect(client.requestAdmission).toHaveBeenCalledWith('agent-1', 'candidate-1');
    expect(client.activatePersonalUse).toHaveBeenCalledWith('agent-1', 'revision-1');
    expect(client.createRelease).not.toHaveBeenCalled();
    expect(progress.mock.calls.map(([value]) => value.stage)).toEqual([
      'preparing',
      'validating',
      'activating'
    ]);
    expect(result.installation.releaseId).toBe('personal-release-1');
  });

  it('refuses to start when the client cannot activate personal use', async () => {
    const client = createClient();
    expect(client.activatePersonalUse).toBeUndefined();

    await expect(
      executeAgentPersonalUseFlow({
        client,
        agentId: 'agent-1',
        draftVersion: 7,
        digest: `sha256:${'e'.repeat(64)}`,
        wait: vi.fn().mockResolvedValue(undefined)
      })
    ).rejects.toThrow(/activatePersonalUse/);
    expect(client.startConstruction).not.toHaveBeenCalled();
  });

  it('never activates when admission denies the draft', async () => {
    const activatePersonalUse = vi.fn().mockResolvedValue(activation);
    const client = createClient({
      activatePersonalUse,
      requestAdmission: vi.fn().mockResolvedValue({
        decision: {
          id: 'decision-denied',
          agentId: 'agent-1',
          candidateId: 'candidate-1',
          candidateDigest: `sha256:${'a'.repeat(64)}`,
          evidenceSetDigest: `sha256:${'b'.repeat(64)}`,
          waiverSetDigest: `sha256:${'c'.repeat(64)}`,
          policyRevision: 'policy-1',
          outcome: 'denied',
          reasonCodes: ['required_suite_failed'],
          decisionDigest: `sha256:${'d'.repeat(64)}`,
          createdBy: 'operator-1',
          createdAt: '2026-08-01T00:00:00Z'
        }
      })
    });

    await expect(
      executeAgentPersonalUseFlow({
        client,
        agentId: 'agent-1',
        draftVersion: 7,
        digest: `sha256:${'e'.repeat(64)}`,
        wait: vi.fn().mockResolvedValue(undefined)
      })
    ).rejects.toEqual(
      expect.objectContaining<Partial<AgentPublishFlowError>>({ code: 'admission_denied' })
    );
    expect(activatePersonalUse).not.toHaveBeenCalled();
    expect(client.createRelease).not.toHaveBeenCalled();
  });
});

describe('buildPublishPluginProviderSelections', () => {
  it('resolves the saved installed component, refuses ambiguous legacy bindings and never falls back', () => {
    const plugin = {
      installationHandle: 'first',
      componentKey: 'tool',
      pluginKey: 'tool',
      definitionRevisionDigest: `sha256:${'1'.repeat(64)}`,
      projectionDigest: `sha256:${'2'.repeat(64)}`,
      packageKey: 'tools',
      packageVersion: '1',
      displayName: 'Tool',
      description: '',
      policyReceiptDigest: `sha256:${'3'.repeat(64)}`,
      interfaceSchemaDigest: `sha256:${'4'.repeat(64)}`,
      componentKind: 'mcp_server' as const,
      protocol: 'mcp' as const,
      operations: ['read']
    };
    const second = { ...plugin, installationHandle: 'second' };
    const binding = { id: 'plugin-tool', pluginDependencyId: 'tool', operations: ['read'] };
    const selected = {
      pluginBindings: [
        { ...binding, packageSource: { installationHandle: 'second', componentKey: 'tool' } }
      ]
    };
    expect(
      buildPublishPluginProviderSelections(selected, { plugins: [plugin, second], skills: [] })[0]
        ?.package?.installationHandle
    ).toBe('second');
    expect(
      buildPublishPluginProviderSelections(
        { pluginBindings: [{ ...selected.pluginBindings[0]!, id: 'files' }] },
        { plugins: [plugin, second], skills: [] }
      )[0]?.package?.installationHandle
    ).toBe('second');
    expect(() =>
      buildPublishPluginProviderSelections(
        { pluginBindings: [binding] },
        { plugins: [plugin, second], skills: [] }
      )
    ).toThrow(expect.objectContaining({ code: 'plugin_provider_ambiguous' }));
    expect(() =>
      buildPublishPluginProviderSelections(selected, { plugins: [plugin], skills: [] })
    ).toThrow(expect.objectContaining({ code: 'plugin_provider_missing' }));
  });
  const memoryBindingSpec = {
    pluginBindings: [
      {
        id: 'plugin-memory',
        pluginDependencyId: 'memory',
        operations: ['recall_context']
      }
    ]
  };

  it.each(['plugin-memory', 'mcp-memory'])(
    'pins %s to its exact active Plugin component',
    (bindingId) => {
      expect(
        buildPublishPluginProviderSelections(
          { pluginBindings: [{ ...memoryBindingSpec.pluginBindings[0]!, id: bindingId }] },
          {
            plugins: [
              {
                installationHandle: 'platform-memory',
                packageKey: 'memory-suite',
                packageVersion: '1.0.0',
                displayName: '记忆（KeeCoMem）',
                description: '会话记忆',
                projectionDigest: `sha256:${'1'.repeat(64)}`,
                policyReceiptDigest: `sha256:${'3'.repeat(64)}`,
                componentKey: 'memory',
                componentKind: 'mcp_server',
                pluginKey: 'memory',
                definitionRevisionDigest: `sha256:${'2'.repeat(64)}`,
                interfaceSchemaDigest: `sha256:${'4'.repeat(64)}`,
                operations: ['recall_context'],
                protocol: 'mcp'
              }
            ],
            skills: []
          }
        )
      ).toEqual([
        {
          bindingId,
          package: {
            installationHandle: 'platform-memory',
            projectionDigest: `sha256:${'1'.repeat(64)}`,
            componentKey: 'memory',
            definitionRevisionDigest: `sha256:${'2'.repeat(64)}`
          }
        }
      ]);
    }
  );

  it('stops before construction when a selected plugin has no publishable provider', () => {
    expect(() =>
      buildPublishPluginProviderSelections(memoryBindingSpec, {
        plugins: [],
        skills: []
      })
    ).toThrow(
      expect.objectContaining<Partial<AgentPublishFlowError>>({
        code: 'plugin_provider_missing'
      })
    );
  });
});

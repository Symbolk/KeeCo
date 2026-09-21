import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthorizedModelAuthoringView } from '@tlaic/shared/api';
import { createRunnableAssistantSpec } from '../model/agentDraftFactory';
import { ConversationalPreviewPanel } from './ConversationalPreviewPanel';

const renderSharedAgentPage = vi.hoisted(() => vi.fn());

vi.mock('@tlaic/shared/agent', () => ({
  default: (props: unknown) => {
    renderSharedAgentPage(props);
    return <div data-testid="shared-agent-conversation" />;
  }
}));

const spec = createRunnableAssistantSpec({
  key: 'support-agent',
  name: '支持智能体',
  goal: '回答支持问题',
  sandbox: true,
  modelId: 'sophnet/qwen3.5-flash',
  modelCatalogId: 'K8UcMDe4FpQW',
  modelRevisionDigest: `sha256:${'a'.repeat(64)}`
});

const models: AuthorizedModelAuthoringView[] = [
  {
    modelCatalogId: 'K8UcMDe4FpQW',
    modelId: 'sophnet/qwen3.5-flash',
    displayName: 'Qwen Flash',
    providerId: 'sophnet',
    providerName: 'SophNet',
    modelTypes: ['llm'],
    modelFeatures: ['tool_call']
  }
];

beforeEach(() => {
  renderSharedAgentPage.mockClear();
});

afterEach(cleanup);

describe('ConversationalPreviewPanel', () => {
  it('reuses the shared conversation surface for an existing agent', () => {
    const onModelChange = vi.fn();
    render(
      <ConversationalPreviewPanel
        agentId="agent-1"
        tenantId="tenant-1"
        spec={spec}
        models={models}
        avatarUrl="/avatar.png"
        onModelChange={onModelChange}
      />
    );

    expect(screen.getByTestId('shared-agent-conversation')).toBeTruthy();
    expect(renderSharedAgentPage).toHaveBeenCalledTimes(1);
    expect(renderSharedAgentPage.mock.lastCall?.[0]).toMatchObject({
      agentProfile: {
        name: '支持智能体',
        avatarUrl: '/avatar.png'
      },
      studioPreview: {
        agentId: 'studio-preview:agent-1',
        agentName: '支持智能体',
        systemPrompt: spec.instructions.system,
        defaultModelId: 'sophnet/qwen3.5-flash',
        models,
        embedded: true,
        onModelChange: expect.any(Function),
        execute: expect.any(Function),
        runtimeFeatures: {
          memory: false,
          sandbox: true
        }
      }
    });

    const forwardedModelChange = renderSharedAgentPage.mock.lastCall?.[0].studioPreview
      .onModelChange as (modelCatalogId: string) => unknown;
    forwardedModelChange('next-model');
    expect(onModelChange).toHaveBeenCalledWith('next-model');

    expect(screen.queryByText(/原子操作|调用链|准备真实运行环境/)).toBeNull();
  });

  it('keeps one stable shared conversation workspace for an unsaved draft', () => {
    const { rerender } = render(
      <ConversationalPreviewPanel tenantId="tenant-1" spec={spec} models={models} />
    );

    rerender(<ConversationalPreviewPanel tenantId="tenant-1" spec={spec} models={models} />);

    const calls = renderSharedAgentPage.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0]?.[0]).toMatchObject({
      studioPreview: {
        agentId: 'studio-preview:draft:tenant-1',
        executionUnavailableReason: '请先保存智能体，再调试沙箱、记忆和真实插件'
      }
    });
    expect(calls[1]?.[0]).toMatchObject({
      studioPreview: { agentId: 'studio-preview:draft:tenant-1' }
    });
  });

  it('does not expose authored plugins as per-turn runtime selectors', () => {
    render(
      <ConversationalPreviewPanel
        tenantId="tenant-1"
        models={models}
        spec={{
          ...spec,
          pluginBindings: [
            ...spec.pluginBindings,
            {
              id: 'plugin-search',
              pluginDependencyId: 'web-search',
              operations: ['search']
            },
            {
              id: 'skill-summary',
              pluginDependencyId: 'summary',
              operations: ['summarize']
            }
          ]
        }}
      />
    );

    const studioPreview = renderSharedAgentPage.mock.lastCall?.[0].studioPreview;
    expect(studioPreview).not.toHaveProperty('plugins');
    expect(studioPreview).not.toHaveProperty('skills');
  });
});

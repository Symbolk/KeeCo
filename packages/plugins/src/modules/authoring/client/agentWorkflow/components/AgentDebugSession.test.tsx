import { cleanup, render as testingRender } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRunnableAgentSpec } from '../model/agentDraftFactory';
import { AgentDebugSession } from './AgentDebugSession';
const conversation = vi.hoisted(() => vi.fn());
import { AgentDebugConversationContext } from '@keeco/shared/pluginUI/agentDebug';
import type { ReactNode } from 'react';
const Conversation = (props: unknown) => {
  conversation(props);
  return null;
};
const render = (ui: ReactNode) =>
  testingRender(ui, {
    wrapper: ({ children }) => (
      <AgentDebugConversationContext.Provider value={Conversation}>
        {children}
      </AgentDebugConversationContext.Provider>
    )
  });

afterEach(() => {
  cleanup();
  conversation.mockClear();
});
const spec = createRunnableAgentSpec({
  key: 'test',
  name: '研究助手',
  goal: '研究',
  sandbox: false,
  modelId: 'model',
  modelCatalogId: 'catalog',
  modelRevisionDigest: `sha256:${'a'.repeat(64)}`
});
const models = [
  {
    modelCatalogId: 'catalog',
    modelId: 'model',
    displayName: 'Model',
    providerId: 'provider',
    providerName: 'Provider',
    modelTypes: ['llm'],
    modelFeatures: []
  }
];
describe('Agent debug Session adapter', () => {
  it('passes the entire draft without exposing a model mutation callback', () => {
    const change = vi.fn();
    render(
      <AgentDebugSession
        agentId="agent"
        tenantId="tenant"
        spec={spec}
        models={models}
        onModelChange={change}
      />
    );
    const props = conversation.mock.lastCall?.[0];
    expect(props).toMatchObject({ agentId: 'agent', spec, unavailableReason: undefined });
    expect(props).not.toHaveProperty('onModelChange');
    expect(props).not.toHaveProperty('systemPrompt');
    expect(change).not.toHaveBeenCalled();
  });
  it('forwards the unsaved workflow choice and an explicit removal', () => {
    const { rerender } = render(
      <AgentDebugSession
        agentId="agent"
        tenantId="tenant"
        spec={spec}
        models={models}
        boundWorkflowId="selected-workflow"
      />
    );
    expect(conversation.mock.lastCall?.[0].boundWorkflowId).toBe('selected-workflow');
    rerender(<AgentDebugSession agentId="agent" tenantId="tenant" spec={spec} models={models} />);
    expect(conversation.mock.lastCall?.[0].boundWorkflowId).toBeNull();
  });

  it('requires a saved identity and an explicit model', () => {
    const { rerender } = render(
      <AgentDebugSession tenantId="tenant" spec={spec} models={models} />
    );
    expect(conversation.mock.lastCall?.[0].unavailableReason).toContain('请先保存');
    rerender(<AgentDebugSession agentId="agent" tenantId="tenant" spec={spec} models={[]} />);
    expect(conversation.mock.lastCall?.[0].unavailableReason).toContain(
      '没有可用于调试的已授权模型'
    );
  });
  it('sends execution requirements to the server without downgrading to a prompt', () => {
    const sandbox = {
      ...spec,
      executionRequirements: { ...spec.executionRequirements, sandbox: true }
    };
    render(<AgentDebugSession agentId="agent" tenantId="tenant" spec={sandbox} models={models} />);
    expect(conversation.mock.lastCall?.[0].spec.executionRequirements.sandbox).toBe(true);
  });
});

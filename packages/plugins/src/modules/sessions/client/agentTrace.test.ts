import { describe, expect, it } from 'vitest';
import { buildAgentTraceMetadata } from './agentTrace';

describe('buildAgentTraceMetadata', () => {
  it('describes the concrete agent without duplicating aliases or request options', () => {
    const metadata = buildAgentTraceMetadata({
      agentId: 'tenant-agent-base',
      agentName: 'BaseAgent',
      runtimeProvider: 'builtin_page'
    });

    expect(metadata).toEqual({
      callerType: 'tl_agent',
      agentId: 'tenant-agent-base',
      agentName: 'BaseAgent',
      callerRuntime: 'builtin_page',
      mode: 'agent'
    });
    expect(metadata).not.toHaveProperty('tenantAgentId');
    expect(metadata).not.toHaveProperty('callerName');
    expect(metadata).not.toHaveProperty('runtimeProvider');
    expect(metadata).not.toHaveProperty('thinking');
    expect(metadata).not.toHaveProperty('webSearch');
  });
});

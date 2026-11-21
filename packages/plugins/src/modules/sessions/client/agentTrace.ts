import type { ChatCompletionRequest } from '@keeco/shared/api';

interface AgentTraceIdentity {
  agentId: string;
  agentName: string;
  runtimeProvider: string;
}

type AgentTraceMetadata = NonNullable<ChatCompletionRequest['tlaicTrace']>;

export function buildAgentTraceMetadata(identity: AgentTraceIdentity): AgentTraceMetadata {
  const callerRuntime = identity.runtimeProvider.trim();
  return {
    callerType: 'tl_agent',
    agentId: identity.agentId.trim(),
    agentName: identity.agentName.trim(),
    ...(callerRuntime ? { callerRuntime } : {}),
    mode: 'agent'
  };
}

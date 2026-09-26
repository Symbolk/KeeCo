export interface AgentLaunchSummary {
  id: string;
  name: string;
  subtitle?: string;
  avatarUrl?: string;
}

export interface AgentMentionNavigationState {
  mentionAgent: AgentLaunchSummary;
}

export function agentMentionNavigationState(
  agent: AgentLaunchSummary
): AgentMentionNavigationState {
  return { mentionAgent: agent };
}

export function readAgentMentionNavigationState(state: unknown): AgentLaunchSummary | undefined {
  if (!isRecord(state) || !isRecord(state.mentionAgent)) return undefined;
  const id = stringValue(state.mentionAgent.id);
  const name = stringValue(state.mentionAgent.name);
  if (!id || !name) return undefined;
  return {
    id,
    name,
    subtitle: stringValue(state.mentionAgent.subtitle),
    avatarUrl: stringValue(state.mentionAgent.avatarUrl)
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

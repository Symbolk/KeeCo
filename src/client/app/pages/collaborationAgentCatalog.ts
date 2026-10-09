import type { AgentCatalogView } from '@tlaic/shared/api';

export function isEnabledAgent(agent: Pick<AgentCatalogView, 'status' | 'tenantStatus'>): boolean {
  return (agent.tenantStatus ?? agent.status) === 'enabled';
}

export function isCollaborationVisibleAgent(
  agent: Pick<
    AgentCatalogView,
    | 'id'
    | 'tenantAgentId'
    | 'agentDefinitionId'
    | 'ownerUserId'
    | 'visibilityPolicy'
    | 'status'
    | 'tenantStatus'
  >,
  options: { userId?: string; selectedAgentIds?: ReadonlySet<string> }
): boolean {
  const identities = [agent.id, agent.tenantAgentId, agent.agentDefinitionId].filter(
    (value): value is string => Boolean(value?.trim())
  );
  const selected = identities.some((identity) => options.selectedAgentIds?.has(identity));
  if (selected) return true;
  if (!isEnabledAgent(agent)) return false;
  if (options.userId && agent.ownerUserId === options.userId) return true;
  const scope = agent.visibilityPolicy?.scope;
  return !scope || scope === 'tenant';
}

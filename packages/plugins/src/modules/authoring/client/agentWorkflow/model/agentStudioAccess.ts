import type { Agent } from '@keeco/shared/api/types/agentLifecycle';

export type AgentImportStudioKind = 'git' | 'source';

export function isPlatformNativeAgent(sourceKind: Agent['sourceKind']) {
  return !sourceKind || sourceKind === 'native';
}

export function importStudioForAgent(
  sourceKind: Agent['sourceKind']
): AgentImportStudioKind | undefined {
  return sourceKind === 'git' || sourceKind === 'source' ? sourceKind : undefined;
}

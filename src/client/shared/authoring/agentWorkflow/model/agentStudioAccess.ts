import type { Agent } from '@tlaic/shared/api';

export type AgentImportStudioKind = 'git' | 'oci' | 'source';

export function isPlatformNativeAgent(sourceKind: Agent['sourceKind']) {
  return !sourceKind || sourceKind === 'native';
}

export function importStudioForAgent(
  sourceKind: Agent['sourceKind']
): AgentImportStudioKind | undefined {
  return sourceKind === 'oci' || sourceKind === 'git' || sourceKind === 'source'
    ? sourceKind
    : undefined;
}

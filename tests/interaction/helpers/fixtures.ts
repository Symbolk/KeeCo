import { newEntityId } from '@keeco/ids';
import type { SemanticAction } from '@keeco/interaction-contracts';
import type { TrustedResourceSpec } from '@keeco/interaction-runtime';
import type { InteractionScope } from '@keeco/interaction-runtime';

/** WP03 test fixtures: valid entity ids and minimal valid contract objects. */

export function testScope(): InteractionScope {
  return { tenantId: newEntityId(), workspaceId: newEntityId() };
}

export function makeSpec(overrides: Partial<TrustedResourceSpec> = {}): TrustedResourceSpec {
  return {
    resourceId: newEntityId(),
    kind: 'browser',
    providerId: 'deterministic',
    providerVersion: '0.1.0',
    nodeId: newEntityId(),
    launchMode: 'isolated',
    ...overrides
  };
}

/** Simplest valid semantic action (activate) against a fresh target. */
export function activateAction(): SemanticAction {
  return {
    kind: 'activate',
    target: { observationId: newEntityId(), targetRef: 'dom:btn-submit', revision: 1 }
  };
}

/** Desktop-class surface key (§9.2: node + OS user session + desktop). */
export function desktopSurfaceKey(
  nodeId: string,
  osSession = 'os-session-1',
  desktop = 'desktop-0'
) {
  return `desktop:${nodeId}:${osSession}:${desktop}`;
}

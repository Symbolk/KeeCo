/**
 * Route policy (P21e), ported from the legacy Go
 * `capabilityconversion/domain/route.go`. The construction-provider choice is
 * sealed at create time from verified request facts; recovery reuses the
 * stored binding and never re-queries "latest".
 */

export const REASON_SIMPLE_STRUCTURED_PROMPT = 'simple_structured_prompt';
export const REASON_PINNED_WORKSPACE_ENDPOINT = 'pinned_workspace_endpoint';
export const ROUTE_POLICY_REVISION_ID = 'conversion-route.tlaic.io/v1';
export const ROUTE_POLICY_DIGEST = 'sha256:conversion-route-v1';

export interface RouteDecision {
  route: 'platform_native' | 'external_workspace';
  reasonCode: string;
  policyRevisionId: string;
  policyDigest: string;
  agentSlotBindingRef: string;
}

/** Thresholds live in this versioned policy document, not in the frontend. */
export function compileRoute(sandboxId: string, serviceName: string): RouteDecision {
  const decision: RouteDecision = {
    route: 'platform_native',
    reasonCode: REASON_SIMPLE_STRUCTURED_PROMPT,
    policyRevisionId: ROUTE_POLICY_REVISION_ID,
    policyDigest: ROUTE_POLICY_DIGEST,
    agentSlotBindingRef: ''
  };
  if (sandboxId.trim() !== '' || serviceName.trim() !== '') {
    decision.route = 'external_workspace';
    decision.reasonCode = REASON_PINNED_WORKSPACE_ENDPOINT;
  }
  return decision;
}

/** Pin the exact construction agent. The ref never contains "latest". */
export function bindingRef(
  grantId: string,
  agentId: string,
  releaseId: string,
  route: string
): string {
  return `${grantId.trim()}|${agentId.trim()}|${releaseId.trim()}|${route.trim()}`;
}

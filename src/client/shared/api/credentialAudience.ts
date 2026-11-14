import { connectionSetupOperation, enterpriseAuthoringOperation } from '@keeco/contracts';

import { createClientCorrelationToken } from './idempotency';

let tabSelector: string | undefined;
let selectedTenant: string | undefined;
export function managementRequestHeaders(path: string, audience: string, enterpriseId: unknown) {
  const headers: Record<string, string> = {};
  if (path.split('?')[0] === '/api/v1/auth/management-session' || audience === 'management') {
    // In memory so even a duplicated tab has its own HttpOnly credential.
    tabSelector ??= createClientCorrelationToken().slice('client:'.length);
    headers['X-KeeCo-Management-Tab'] = tabSelector;
    if (audience === 'management') {
      const tenant = typeof enterpriseId === 'string' ? enterpriseId : selectedTenant;
      headers['X-KeeCo-Management-Scope'] =
        tenant === undefined ? 'unselected' : tenant ? `tenant/${tenant}` : 'platform';
    }
  }
  return headers;
}

let managementActive = false;
let selectionGeneration = 0;
export const MANAGEMENT_SESSION_EXPIRED = 'keeco:management-session-expired';
export function setManagementCredentialActive(active: boolean): void {
  selectionGeneration++;
  managementActive = active;
  selectedTenant = undefined;
}
/** A background window's cleanup cannot clear a newer foreground selection. */
export function beginManagementCredentialSelection(tenantId?: string): () => void {
  const generation = ++selectionGeneration;
  managementActive = true;
  selectedTenant = tenantId;
  return () => {
    if (generation === selectionGeneration) {
      managementActive = false;
      selectedTenant = undefined;
    }
  };
}
/** Selects a separate HttpOnly cookie; this flag grants no server authority. */
export function credentialAudienceFor(path: string, enterpriseId?: unknown): 'use' | 'management' {
  if (!managementActive) return 'use';
  if (/^\/api\/(?:center\/)?v1\/(?:auth|me)(?:\/|$)/.test(path)) return 'use';
  if (/(?:\/available|\/invoke|\/call|\/execute|\/runs|\/hub)(?:\/|$)/.test(path)) return 'use';
  if (connectionSetupOperation(path)) return 'management';
  if (enterpriseId && enterpriseAuthoringOperation(path)) return 'management';
  return path.startsWith('/api/center/v1/') ||
    path.startsWith('/prometheus/') ||
    path === '/api/v1/plugin-harness/lifecycle-status' ||
    /^\/api\/v1\/enterprise-codes(?:\/revoke)?$/.test(path.split('?')[0]!) ||
    /^\/api\/v1\/(?:workflows\/authorization-mode|mcp\/(?:approvals|input-requests|endpoint-addresses)|imports\/ecosystem)(?:\/|$)/.test(
      path
    ) ||
    /^\/api\/v1\/interactions\/(?:ops|enterprise-attach-endpoints|enterprise-devices|computer-use)(?:\/|$)/.test(
      path
    ) ||
    /^\/api\/v1\/(?:identity|users|teams|org|quota|billing|websearch|gateway|gateway-keys|audit|login-events|usage|ops|observability|monitor|sandboxes|settings|capability-permission-policies|agent-center|model-specs|model-hub|protocol-specs|a2a-peers|tags|knowledge|model-providers|model-grants|model-routes|models|skills|skill|skill-imports|standard-plugins|plugin-packages|plugin-installations|runtime-plugins|runtime-compositions|plugin-configuration|service-accounts)(?:\/|$)/.test(
      path
    )
    ? 'management'
    : 'use';
}

import { agentManagementOperation } from '@keeco/contracts';
import { readHostBridge } from '../host/hostBridge';

let managementActive = false;
let selectionGeneration = 0;
export const MANAGEMENT_SESSION_EXPIRED = 'keeco:management-session-expired';
export function setManagementCredentialActive(active: boolean): void {
  selectionGeneration++;
  managementActive = active;
}
/** A background window's cleanup cannot clear a newer foreground selection. */
export function beginManagementCredentialSelection(): () => void {
  const generation = ++selectionGeneration;
  managementActive = true;
  return () => {
    if (generation === selectionGeneration) managementActive = false;
  };
}
/** Selects a separate HttpOnly cookie; this flag grants no server authority. */
export function credentialAudienceFor(path: string, enterpriseId?: unknown): 'use' | 'management' {
  if (!managementActive || readHostBridge()) return 'use';
  if (/^\/api\/(?:center\/)?v1\/(?:auth|me)(?:\/|$)/.test(path)) return 'use';
  if (/(?:\/available|\/invoke|\/call|\/execute|\/runs|\/hub)(?:\/|$)/.test(path)) return 'use';
  if (enterpriseId && agentManagementOperation(path)) return 'management';
  return path.startsWith('/api/center/v1/') ||
    path.startsWith('/prometheus/') ||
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

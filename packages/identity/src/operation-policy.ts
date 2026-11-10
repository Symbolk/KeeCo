import { combinedPermissionDefinitions } from './resource-permissions.js';

/** Operation semantics, independent of roles, HTTP verbs and UI placement. */
export type OperationClass = 'use' | 'self-service' | 'management';
export type OperationProfile = 'use-only' | 'web';

const USE_PERMISSIONS = new Set([
  // Legacy membership gate also used by device delegation. It does not grant
  // access to management screens; those require a management surface separately.
  'workspace.access',
  'plugin.read',
  'plugin.invoke',
  'mcp.connect',
  'mcp.list',
  'mcp.call',
  'tenant.skill.list',
  'tenant.skill.get',
  'tenant.skill.assets.get',
  'tenant.skill.revisions.get',
  'tenant.skill-imports.search',
  'tenant.skill-imports.markets.list',
  'tenant.skill-imports.preview'
]);
const SELF_SERVICE_PERMISSIONS = new Set(['usage.view_self', 'workflow.author']);

/** Snapshot of known legacy operations. Coarse lifecycle permissions stay
 * management until personal authoring/installing has its own scoped contract.
 * New/custom permissions never become use-side capabilities by their name. */
export const PERMISSION_OPERATIONS: Readonly<Record<string, OperationClass>> = Object.freeze(
  Object.fromEntries(
    combinedPermissionDefinitions().map(({ code }): [string, OperationClass] => [
      code,
      SELF_SERVICE_PERMISSIONS.has(code)
        ? 'self-service'
        : USE_PERMISSIONS.has(code)
          ? 'use'
          : 'management'
    ])
  )
);

export function permissionOperationClass(permission: string): OperationClass | null {
  return Object.hasOwn(PERMISSION_OPERATIONS, permission)
    ? PERMISSION_OPERATIONS[permission]!
    : null;
}

/** A ceiling, never an authorization grant. Construct profile from a trusted
 * host/session boundary; never forward a request header/body as the profile. */
export function operationAvailable(profile: OperationProfile, permission: string): boolean {
  if (profile === 'web') return true; // The existing authority still judges the grant.
  if (profile !== 'use-only') return false;
  const kind = permissionOperationClass(permission);
  return kind === 'use' || kind === 'self-service';
}

/**
 * Separate operating facts for browser/desktop resources and Computer Use.
 * Capacity, driver pin, device reachability, KeeCo authorization and OS
 * authorization are different gates. A refusal from one does not get reported
 * as another.
 */

export type KeeCoComputerGrant = 'granted' | 'denied' | 'revoked' | 'unset' | 'unknown';
export type DriverGate = 'verified' | 'failed' | 'unconfigured';
export type ReachabilityGate = 'reachable' | 'unreachable' | 'unknown';
export type OsAuthorizationGate = 'granted' | 'denied' | 'pending' | 'unknown' | 'not_applicable';

export interface ComputerUseGates {
  readonly driver: DriverGate;
  readonly reachability: ReachabilityGate;
  readonly keecoAuthorization: KeeCoComputerGrant;
  readonly osAuthorization: OsAuthorizationGate;
}

export function computerGrantRefusal(grant: KeeCoComputerGrant): string {
  if (grant === 'denied') return 'keeco_authorization_denied';
  if (grant === 'revoked') return 'keeco_authorization_revoked';
  if (grant === 'unknown') return 'keeco_authorization_unknown';
  return 'keeco_authorization_required';
}

export function computerGrantMessage(grant: KeeCoComputerGrant): string {
  if (grant === 'denied') return '电脑操作的 KeeCo 授权已拒绝。';
  if (grant === 'revoked') return '电脑操作的 KeeCo 授权已撤销。';
  if (grant === 'unknown') return '无法确认电脑操作的 KeeCo 授权。';
  return '电脑操作尚未获得 KeeCo 授权。';
}

export function classifyDriver(input: { configured: boolean; verified: boolean }): DriverGate {
  if (!input.configured) return 'unconfigured';
  return input.verified ? 'verified' : 'failed';
}

export function classifyReachability(input: {
  probeError: string | null;
  capabilities: unknown | null;
}): ReachabilityGate {
  if (input.probeError) return 'unreachable';
  if (input.capabilities) return 'reachable';
  return 'unknown';
}

export function classifyOsAuthorization(
  states: ReadonlyArray<{ permission: string; state: string }> | null | undefined
): OsAuthorizationGate {
  if (!states) return 'unknown';
  if (states.length === 0) return 'not_applicable';
  if (states.some((row) => row.state === 'denied')) return 'denied';
  if (states.some((row) => row.state === 'prompt')) return 'pending';
  if (states.some((row) => row.state !== 'granted' && row.state !== 'not_applicable'))
    return 'unknown';
  return states.some((row) => row.state === 'granted') ? 'granted' : 'not_applicable';
}

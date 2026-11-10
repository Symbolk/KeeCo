/**
 * Separate operating facts for browser/desktop resources and Computer Use.
 * Capacity, driver pin, device reachability, KeeCo authorization and OS
 * authorization are different gates. A refusal from one does not get reported
 * as another.
 */

export const COMPUTER_GRANT_CAPABILITIES = [
  'computer.open',
  'computer.observe',
  'computer.act',
  'computer.close'
] as const;

export type KeeCoComputerGrant = 'granted' | 'denied' | 'revoked' | 'unset' | 'unknown';
export type DriverGate = 'verified' | 'failed' | 'unconfigured';
export type ReachabilityGate = 'reachable' | 'unreachable' | 'unknown';
export type OsAuthorizationGate = 'granted' | 'denied' | 'pending' | 'unknown' | 'not_applicable';

export interface ComputerGrantRow {
  readonly capability: string;
  readonly executorKey: string;
  readonly enabled: boolean;
  readonly mode: 'unset' | 'allow' | 'deny' | null;
  readonly authorizationScope: unknown;
}

export interface ComputerUseGates {
  readonly driver: DriverGate;
  readonly reachability: ReachabilityGate;
  readonly keecoAuthorization: KeeCoComputerGrant;
  readonly osAuthorization: OsAuthorizationGate;
}

export const COMPUTER_GRANT_SQL = `SELECT executor_key, capability, enabled, mode, authorization_scope
  FROM account_capability_settings
  WHERE account_id = $1
    AND executor_key = ANY($2::text[])
    AND capability = ANY($3::text[])`;

export function mapComputerGrantRow(row: {
  executor_key: string;
  capability: string;
  enabled: boolean;
  mode: string | null;
  authorization_scope: unknown;
}): ComputerGrantRow {
  return {
    executorKey: row.executor_key,
    capability: row.capability,
    enabled: row.enabled === true,
    mode: row.mode === 'allow' || row.mode === 'deny' || row.mode === 'unset' ? row.mode : null,
    authorizationScope: row.authorization_scope
  };
}

/** One stored setting. No row means the account has never granted this capability. */
export function classifyComputerGrant(row: ComputerGrantRow | undefined): KeeCoComputerGrant {
  if (!row) return 'unset';
  if (row.mode === 'deny') return 'denied';
  if (row.mode === 'allow' && row.enabled && row.authorizationScope != null) return 'granted';
  if (row.mode === 'unset' || row.enabled === false) return 'revoked';
  return 'unset';
}

/** The console fact is the account's own assistant grant for every computer capability. */
export function aggregateComputerGrant(rows: readonly ComputerGrantRow[]): KeeCoComputerGrant {
  const states = COMPUTER_GRANT_CAPABILITIES.map((capability) =>
    classifyComputerGrant(
      rows.find((row) => row.executorKey === 'builtin:assistant' && row.capability === capability)
    )
  );
  if (states.includes('denied')) return 'denied';
  if (states.includes('revoked')) return 'revoked';
  if (states.every((state) => state === 'granted')) return 'granted';
  return 'unset';
}

/**
 * A call needs the account grant. An installed agent also needs its own grant,
 * and cannot use the account grant to skip a denial or revocation.
 */
export function effectiveComputerGrant(
  rows: readonly ComputerGrantRow[],
  executorKey: string,
  capability: string
): KeeCoComputerGrant {
  const personal = classifyComputerGrant(
    rows.find((row) => row.executorKey === 'builtin:assistant' && row.capability === capability)
  );
  if (personal !== 'granted') return personal;
  if (executorKey === 'builtin:assistant') return 'granted';
  return classifyComputerGrant(
    rows.find((row) => row.executorKey === executorKey && row.capability === capability)
  );
}

/** Same executor key the capability ledger uses for computer tools. */
export function computerGrantExecutor(run: {
  binding?: {
    agentDebug?: { agentId: string; behaviorDigest: string } | null;
    agent?: { agentId: string; installationId: string } | null;
  } | null;
}): string {
  if (run.binding?.agentDebug)
    return `debug:${run.binding.agentDebug.agentId}:${run.binding.agentDebug.behaviorDigest}`;
  if (run.binding?.agent)
    return `agent:${run.binding.agent.agentId}:${run.binding.agent.installationId}`;
  return 'builtin:assistant';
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

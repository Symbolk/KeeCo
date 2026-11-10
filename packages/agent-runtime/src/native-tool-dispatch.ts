import type { NativeToolDispatchReference } from '@keeco/contracts';
import { isBindingIntact } from './execution/binding.js';
import { runDeadlineAt, type RunRecord } from './domain/state.js';
import { requireDefaultAgentRuntimeDeepEqual } from './platform-facilities.js';

/** One atomic ledger observation, not a transferable grant. Re-read after
 * asynchronous authorization and at each resource execution boundary. */
export interface NativeToolDispatchSnapshot {
  readonly reference: NativeToolDispatchReference;
  readonly resourceCommit?: 'pg-atomic-v1';
  readonly generation: number;
  readonly bindingDigest: string;
  readonly capabilityId: string;
  readonly capabilityVersion: string;
  readonly arguments: Record<string, unknown>;
  readonly sideEffect: 'none' | 'idempotent' | 'external-unknown';
  readonly schemaDigest: string;
  readonly expiresAt: string;
}

export interface NativeToolDispatchRow {
  native_intent: unknown;
  native_lease_expires_at: string | Date;
  native_now: string | Date;
}

/** The join checks the original claim-time fence, never a newly read holder. */
export function nativeToolDispatchQuery(reference: NativeToolDispatchReference, sqlite: boolean) {
  const p = (n: number) => (sqlite ? '?' : `$${n}`);
  const clock = sqlite ? "strftime('%Y-%m-%dT%H:%M:%fZ','now')" : 'clock_timestamp()';
  const time = (value: string) => (sqlite ? `julianday(${value})` : value);
  return {
    sql: `SELECT r.*,c.intent AS native_intent,m.lease_expires_at AS native_lease_expires_at,${clock} AS native_now
      FROM agent_runs r JOIN agent_session_mappings m ON m.run_id=r.id AND m.tenant_id=r.tenant_id
      JOIN agent_call_correlations c ON c.run_id=r.id AND c.writer_fence=m.writer_fence
      WHERE r.id=${p(1)} AND m.runtime_session_id=${p(2)} AND m.writer_fence=${p(3)}
      AND c.call_id=${p(4)} AND c.attempt_id=${p(5)}
      AND r.lease_generation=${p(6)} AND ${sqlite ? "json_extract(r.binding,'$.closureDigest')" : "r.binding->>'closureDigest'"}=${p(7)}
      AND r.status='running' AND r.execution_kind='harness'
      AND ${sqlite ? "json_extract(r.barrier,'$.active')=0 AND r.execution_scope IS NULL" : "r.barrier->>'active'='false' AND keeco_owns_execution(r.execution_scope)"}
      AND m.released_at IS NULL AND ${time('m.lease_expires_at')}>${time(clock)}
      AND c.kind='tool' AND c.dispatch_state='in-flight'
      AND c.receipt_recorded_at IS NULL AND c.receipt IS NULL`,
    params: [
      reference.runId,
      reference.runtimeSessionId,
      reference.writerFence,
      reference.callId,
      reference.attemptId,
      reference.generation,
      reference.bindingDigest
    ]
  };
}

export function nativeToolDispatchSnapshot(
  reference: NativeToolDispatchReference,
  run: RunRecord,
  row: NativeToolDispatchRow
): NativeToolDispatchSnapshot | null {
  if (
    reference.kind !== 'native-tool' ||
    !run.binding ||
    !isBindingIntact(run.binding) ||
    !requireDefaultAgentRuntimeDeepEqual().deepStrictEqual(
      run.input.principal,
      run.binding.principal
    )
  )
    return null;
  let intent: Record<string, unknown>;
  try {
    intent =
      typeof row.native_intent === 'string' ? JSON.parse(row.native_intent) : row.native_intent;
  } catch {
    return null;
  }
  if (!intent || typeof intent !== 'object' || Array.isArray(intent) || 'notDispatched' in intent)
    return null;
  const pin = intent['executionPin'] as { capability?: unknown } | undefined;
  const tool = run.binding.tools.find((tool) => tool.capability === pin?.capability);
  const args = intent['arguments'];
  const effect = intent['sideEffect'];
  const digest = intent['schemaDigest'];
  if (
    !tool ||
    !args ||
    typeof args !== 'object' ||
    Array.isArray(args) ||
    !['none', 'idempotent', 'external-unknown'].includes(String(effect)) ||
    typeof digest !== 'string' ||
    !/^sha256:[a-f0-9]{64}$/.test(digest)
  )
    return null;
  const expires = Math.min(
    runDeadlineAt(run) ?? Infinity,
    new Date(row.native_lease_expires_at).getTime()
  );
  if (!Number.isFinite(expires) || !(expires > new Date(row.native_now).getTime())) return null;
  return {
    reference: { ...reference },
    ...(intent.resourceCommit === 'pg-atomic-v1'
      ? { resourceCommit: 'pg-atomic-v1' as const }
      : {}),
    generation: run.leaseGeneration,
    bindingDigest: run.binding.closureDigest,
    capabilityId: tool.capability,
    capabilityVersion: tool.capabilityVersion,
    arguments: args as Record<string, unknown>,
    sideEffect: effect as NativeToolDispatchSnapshot['sideEffect'],
    schemaDigest: digest,
    expiresAt: new Date(expires).toISOString()
  };
}

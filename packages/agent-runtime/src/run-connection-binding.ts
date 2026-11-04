import type { NativeToolDispatchReference, ResolveResultView } from '@keeco/contracts';
import {
  nativeToolDispatchQuery,
  type NativeToolDispatchSnapshot
} from './native-tool-dispatch.js';
import { isBindingIntact } from './execution/binding.js';
import {
  runDeadlineAt,
  type RunRecord,
  type CallRecord,
  type AttemptRecord
} from './domain/state.js';

/** A resource reference in the existing Run ledger, never a permission or credential. */
export type RunConnectionSelection = Exclude<ResolveResultView, { kind: 'required' }>;
export interface BindRunConnectionInput {
  native?: NativeToolDispatchReference;
  runId: string;
  callId: string;
  attemptId: string;
  generation: number;
  bindingDigest: string;
  connectorId: string;
  selection: RunConnectionSelection;
}
export function runConnectionAdmission(
  input: BindRunConnectionInput,
  run: RunRecord | null | undefined,
  call: CallRecord | null | undefined,
  attempt: AttemptRecord | null | undefined,
  now: number
): boolean {
  const tool = run?.binding?.tools.find((entry) => entry.capability === call?.capabilityId);
  return Boolean(
    !input.native &&
    run &&
    call &&
    attempt &&
    run.binding &&
    isBindingIntact(run.binding) &&
    run.id === input.runId &&
    run.status === 'running' &&
    !run.barrier.active &&
    run.leaseGeneration === input.generation &&
    run.binding.closureDigest === input.bindingDigest &&
    (runDeadlineAt(run) ?? Infinity) > now &&
    call.id === input.callId &&
    call.runId === run.id &&
    call.kind === 'tool' &&
    call.status === 'dispatched' &&
    call.generation === input.generation &&
    (!call.deadlineAt || call.deadlineAt.getTime() > now) &&
    attempt.id === input.attemptId &&
    attempt.runId === run.id &&
    attempt.callId === call.id &&
    attempt.status === 'in-flight' &&
    attempt.generation === input.generation &&
    attempt.leaseExpiresAt.getTime() > now &&
    tool?.connector?.connectorId === input.connectorId &&
    (tool.connector.storeBinding
      ? input.selection.kind === 'local' &&
        tool.connector.connectionId === input.selection.connectionId
      : tool.connector.connectionId === null) &&
    tool.capabilityVersion === call.capabilityVersion &&
    tool.connector.grantedOperations.some(
      (operation) => call.capabilityId === `connector.${input.connectorId}.${operation}`
    ) &&
    input.selection.connectionId &&
    (input.selection.kind === 'local' ||
      (input.selection.kind === 'remote' && input.selection.linkId))
  );
}

/** The final in-transaction fence also runs after any database lock wait. */
export function runConnectionFence(
  input: BindRunConnectionInput,
  deadline: number | null,
  sqlite: boolean
) {
  const value = (index: number) => (sqlite ? '?' : `$${index}`);
  const clock = sqlite ? "julianday('now')" : 'clock_timestamp()';
  const time = (column: string) => (sqlite ? `julianday(${column})` : column);
  return {
    sql: `SELECT 1 FROM agent_runs r JOIN agent_calls c ON c.run_id=r.id
      JOIN agent_attempts a ON a.run_id=r.id AND a.call_id=c.id
      WHERE r.id=${value(1)} AND c.id=${value(2)} AND a.id=${value(3)}
        AND r.status='running' AND r.lease_generation=${value(4)}
        AND c.generation=r.lease_generation AND a.generation=r.lease_generation
        AND ${sqlite ? "json_extract(r.barrier,'$.active')=0" : "r.barrier->>'active'='false'"}
        AND ${sqlite ? "json_extract(r.binding,'$.closureDigest')" : "r.binding->>'closureDigest'"}=${value(5)}
        AND c.status='dispatched' AND a.status='in-flight'
        AND ${time('a.lease_expires_at')}>${clock}
        AND (c.deadline_at IS NULL OR ${time('c.deadline_at')}>${clock})
        AND ${time(sqlite ? value(6) : `${value(6)}::timestamptz`)}>${clock}`,
    params: [
      input.runId,
      input.callId,
      input.attemptId,
      input.generation,
      input.bindingDigest,
      new Date(deadline ?? 253402300799000).toISOString()
    ]
  };
}

/** Native callers use their durable correlation, never manufactured legacy rows. */
export function nativeRunConnectionAdmission(
  input: BindRunConnectionInput,
  run: RunRecord,
  snapshot: NativeToolDispatchSnapshot | null
): boolean {
  const ref = input.native;
  const tool = run.binding?.tools.find((entry) => entry.capability === snapshot?.capabilityId);
  return Boolean(
    ref &&
    snapshot &&
    ref.runId === input.runId &&
    ref.callId === input.callId &&
    ref.attemptId === input.attemptId &&
    ref.generation === input.generation &&
    ref.bindingDigest === input.bindingDigest &&
    tool?.connector &&
    tool.connector.connectorId === input.connectorId &&
    (tool.connector.storeBinding
      ? input.selection.kind === 'local' &&
        tool.connector.connectionId === input.selection.connectionId
      : tool.connector.connectionId === null) &&
    tool.connector.grantedOperations.some(
      (operation) =>
        tool.capability === `connector.${input.connectorId}.${operation}` &&
        tool.operations.includes(operation)
    ) &&
    input.selection.connectionId &&
    (input.selection.kind === 'local' ||
      (input.selection.kind === 'remote' && input.selection.linkId))
  );
}

export function nativeRunConnectionFence(
  input: BindRunConnectionInput,
  deadline: number | null,
  sqlite: boolean
) {
  const query = nativeToolDispatchQuery(input.native!, sqlite);
  return {
    sql: `${query.sql} AND ${sqlite ? "julianday(?)>julianday('now')" : '$8::timestamptz>clock_timestamp()'}`,
    params: [...query.params, new Date(deadline ?? 253402300799000).toISOString()]
  };
}

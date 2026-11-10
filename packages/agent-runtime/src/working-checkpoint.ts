import { requireDefaultAgentRuntimeHash } from './platform-facilities.js';
import { z } from 'zod';
import { runStatusSchema } from '@keeco/contracts';
import type { RunWorkingSnapshot, WorkingRunIdentity } from './task-working-state.js';

const id = z.string().min(1).max(256);
const hash = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const counter = z.number().int().nonnegative();
const plan = z.array(
  z.strictObject({ text: z.string(), status: z.enum(['pending', 'in_progress', 'completed']) })
);
const declaredPlan = z.array(
  z.object({ text: z.string(), status: z.enum(['pending', 'in_progress', 'completed']) })
);
const fact = z.strictObject({
  callId: id,
  tool: id,
  status: z.enum(['pending', 'running', 'succeeded', 'failed', 'canceled', 'refused', 'unknown']),
  recordedAt: z.iso.datetime(),
  generation: counter.nullable(),
  plan: plan.nullable()
});
const adoption = z
  .strictObject({
    coverage: z.enum(['driver-recorded', 'native-recorded', 'unavailable']),
    adopted: z.array(z.strictObject({ inputId: id, text: z.string() })),
    pending: z.array(z.strictObject({ inputId: id, text: z.string() })),
    processingReceipts: z
      .array(z.strictObject({ inputId: id, sessionEventSeq: counter, processedEventSeq: counter }))
      .optional()
  })
  .refine((value) => {
    if (value.coverage !== 'native-recorded') return value.processingReceipts === undefined;
    const receipts = value.processingReceipts;
    const ids = [...value.adopted, ...value.pending].map((input) => input.inputId);
    return (
      !!receipts &&
      receipts.length === value.adopted.length &&
      new Set(ids).size === ids.length &&
      receipts.every(
        (receipt, index) =>
          receipt.inputId === value.adopted[index]?.inputId &&
          receipt.processedEventSeq > receipt.sessionEventSeq
      )
    );
  }, 'Native input adoption requires matching durable processing receipts');
const fence = z.strictObject({
  authorityDigest: hash,
  driverVersion: counter,
  generation: counter,
  status: runStatusSchema
});
const body = z.strictObject({
  version: z.literal('working-checkpoint-v1'),
  policyVersion: z.literal('ledger-facts-v1'),
  runId: id,
  tenantId: z.string(),
  workspaceId: z.string(),
  fence,
  prompt: z.string(),
  inputAdoption: adoption,
  calls: z.array(fact)
});
const checkpointSchema = body.extend({ digest: hash });
export type WorkingStateCheckpoint = z.infer<typeof checkpointSchema>;
export type WorkingCheckpointScope = Pick<WorkingStateCheckpoint, 'tenantId' | 'workspaceId'>;
const deltaSchema = z.strictObject({
  version: z.literal('working-delta-v1'),
  baseDigest: hash,
  targetDigest: hash,
  runId: id,
  tenantId: z.string(),
  workspaceId: z.string(),
  fence,
  prompt: z.string(),
  inputAdoption: adoption,
  upsertedCalls: z.array(fact),
  removedCallIds: z.array(id)
});
export type WorkingStateDelta = z.infer<typeof deltaSchema>;

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, canonical(item)])
    );
  return value;
}
const encoded = (value: unknown) => JSON.stringify(canonical(value));
const digest = (value: unknown) =>
  `sha256:${requireDefaultAgentRuntimeHash().sha256Hex(encoded(value))}`;
const order = (a: z.infer<typeof fact>, b: z.infer<typeof fact>) =>
  a.recordedAt < b.recordedAt
    ? -1
    : a.recordedAt > b.recordedAt
      ? 1
      : a.callId < b.callId
        ? -1
        : a.callId > b.callId
          ? 1
          : 0;
function unique(ids: readonly string[]) {
  if (new Set(ids).size !== ids.length) throw new Error('working_checkpoint_duplicate_call');
}
function seal(value: z.infer<typeof body>): WorkingStateCheckpoint {
  const parsed = body.parse(value);
  unique(parsed.calls.map((call) => call.callId));
  parsed.calls.sort(order);
  return { ...parsed, digest: digest(parsed) };
}
/** Checks integrity, not authority. A digest does not confer permission to resume or disclose. */
export function readWorkingCheckpoint(value: unknown): WorkingStateCheckpoint {
  const parsed = checkpointSchema.parse(value);
  const { digest: expected, ...data } = parsed;
  const checked = seal(data);
  if (checked.digest !== expected) throw new Error('working_checkpoint_digest_mismatch');
  return checked;
}
function identityFence(run: WorkingRunIdentity) {
  const { driverVersion, leaseGeneration, status, executionKind, ...authority } = run;
  return {
    driverVersion,
    generation: leaseGeneration,
    status,
    authorityDigest: digest({ ...authority, executionKind: executionKind ?? 'legacy' })
  };
}
/** Captures deterministic ledger facts only; never a driver rewind or model-authored summary. */
export function createWorkingCheckpoint(snapshot: RunWorkingSnapshot): WorkingStateCheckpoint {
  return seal({
    version: 'working-checkpoint-v1',
    policyVersion: 'ledger-facts-v1',
    runId: snapshot.run.id,
    tenantId: snapshot.run.tenantId,
    workspaceId: snapshot.run.workspaceId,
    fence: identityFence(snapshot.run),
    prompt: snapshot.prompt,
    inputAdoption: adoption.parse(snapshot.inputAdoption),
    calls: snapshot.calls.map((call) => ({
      callId: call.callId,
      tool: call.tool,
      status: call.status,
      recordedAt: call.recordedAt,
      generation: call.generation,
      plan:
        ['agent.plan', 'agent.finish'].includes(call.tool) && call.status === 'succeeded'
          ? (declaredPlan.safeParse(call.plan).data ?? null)
          : null
    }))
  });
}
export interface WorkingCheckpointSourceHead {
  readonly run: WorkingRunIdentity;
  /** Computed from current authoritative facts, never copied from the stored checkpoint. */
  readonly digest: string;
}
export function workingCheckpointSourceHead(
  snapshot: RunWorkingSnapshot
): WorkingCheckpointSourceHead {
  return { run: structuredClone(snapshot.run), digest: createWorkingCheckpoint(snapshot).digest };
}
/** Caller supplies freshly authorized identity AND fact watermark; Run version alone misses reconciled calls. */
export function restoreWorkingCheckpoint(
  value: unknown,
  head: WorkingCheckpointSourceHead
): RunWorkingSnapshot {
  const checkpoint = readWorkingCheckpoint(value);
  const { run } = head;
  if (
    checkpoint.runId !== run.id ||
    checkpoint.tenantId !== run.tenantId ||
    checkpoint.workspaceId !== run.workspaceId ||
    encoded(checkpoint.fence) !== encoded(identityFence(run))
  )
    throw new Error('working_checkpoint_identity_changed');
  if (checkpoint.digest !== head.digest) throw new Error('working_checkpoint_source_changed');
  return {
    run: structuredClone(run),
    prompt: checkpoint.prompt,
    inputAdoption: checkpoint.inputAdoption,
    calls: checkpoint.calls
  };
}
function sameBranch(
  base: WorkingStateCheckpoint,
  next: Pick<WorkingStateCheckpoint, 'runId' | 'tenantId' | 'workspaceId' | 'fence'>
) {
  if (
    base.runId !== next.runId ||
    base.tenantId !== next.tenantId ||
    base.workspaceId !== next.workspaceId ||
    base.fence.authorityDigest !== next.fence.authorityDigest ||
    base.fence.generation !== next.fence.generation ||
    base.fence.driverVersion > next.fence.driverVersion
  )
    throw new Error('working_checkpoint_rebase_required');
}
export function createWorkingDelta(baseValue: unknown, targetValue: unknown): WorkingStateDelta {
  const base = readWorkingCheckpoint(baseValue),
    target = readWorkingCheckpoint(targetValue);
  sameBranch(base, target);
  const before = new Map(base.calls.map((call) => [call.callId, call]));
  const after = new Set(target.calls.map((call) => call.callId));
  return {
    version: 'working-delta-v1',
    baseDigest: base.digest,
    targetDigest: target.digest,
    runId: target.runId,
    tenantId: target.tenantId,
    workspaceId: target.workspaceId,
    fence: target.fence,
    prompt: target.prompt,
    inputAdoption: target.inputAdoption,
    upsertedCalls: target.calls.filter(
      (call) => encoded(before.get(call.callId)) !== encoded(call)
    ),
    removedCallIds: base.calls.filter((call) => !after.has(call.callId)).map((call) => call.callId)
  };
}
export function applyWorkingDelta(baseValue: unknown, value: unknown): WorkingStateCheckpoint {
  const base = readWorkingCheckpoint(baseValue),
    delta = deltaSchema.parse(value);
  if (delta.baseDigest !== base.digest) throw new Error('working_delta_base_mismatch');
  sameBranch(base, delta);
  unique(delta.removedCallIds);
  unique(delta.upsertedCalls.map((call) => call.callId));
  const calls = new Map(base.calls.map((call) => [call.callId, call]));
  for (const id of delta.removedCallIds) {
    if (!calls.delete(id) || delta.upsertedCalls.some((call) => call.callId === id))
      throw new Error('working_delta_removal_invalid');
  }
  for (const call of delta.upsertedCalls) calls.set(call.callId, call);
  const result = seal({
    version: base.version,
    policyVersion: base.policyVersion,
    runId: delta.runId,
    tenantId: delta.tenantId,
    workspaceId: delta.workspaceId,
    fence: delta.fence,
    prompt: delta.prompt,
    inputAdoption: delta.inputAdoption,
    calls: [...calls.values()]
  });
  if (result.digest !== delta.targetDigest) throw new Error('working_delta_target_mismatch');
  return result;
}

export interface WorkingCheckpointRecord {
  readonly revision: number;
  readonly checkpoint: WorkingStateCheckpoint;
}
export type WorkingCheckpointWrite =
  { outcome: 'written' | 'replayed'; record: WorkingCheckpointRecord } | { outcome: 'conflict' };
/** Host storage, not an authorization port. It must never be exposed directly to model/user input. */
export interface WorkingCheckpointStore {
  load(scope: WorkingCheckpointScope, runId: string): Promise<WorkingCheckpointRecord | null>;
  save(
    scope: WorkingCheckpointScope,
    checkpoint: WorkingStateCheckpoint,
    expectedRevision: number
  ): Promise<WorkingCheckpointWrite>;
  remove(scope: WorkingCheckpointScope, runId: string, expectedRevision: number): Promise<boolean>;
}
/** Fresh ledger facts remain the authority. A concurrent cache writer cannot change this read. */
export async function reconcileWorkingCheckpoint(
  store: WorkingCheckpointStore,
  snapshot: RunWorkingSnapshot
) {
  const target = createWorkingCheckpoint(snapshot);
  const scope = { tenantId: target.tenantId, workspaceId: target.workspaceId };
  const current = await store.load(scope, target.runId);
  let material = target;
  let mode: 'created' | 'restored' | 'advanced' | 'rebased' = 'created';
  if (current) {
    if (current.checkpoint.digest === target.digest) {
      material = readWorkingCheckpoint(current.checkpoint);
      mode = 'restored';
    } else {
      try {
        material = applyWorkingDelta(
          current.checkpoint,
          createWorkingDelta(current.checkpoint, target)
        );
        mode = 'advanced';
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'working_checkpoint_rebase_required')
          throw error;
        mode = 'rebased';
      }
    }
  }
  const write =
    mode === 'restored' ? null : await store.save(scope, material, current?.revision ?? 0);
  return {
    snapshot: restoreWorkingCheckpoint(material, { run: snapshot.run, digest: target.digest }),
    mode,
    persisted: write?.outcome !== 'conflict'
  };
}
export function assertWorkingCheckpointScope(
  scope: WorkingCheckpointScope,
  checkpoint: WorkingStateCheckpoint
) {
  if (scope.tenantId !== checkpoint.tenantId || scope.workspaceId !== checkpoint.workspaceId)
    throw new Error('working_checkpoint_scope_denied');
}
export function assertWorkingCheckpointRevision(revision: number) {
  if (!Number.isSafeInteger(revision) || revision < 0)
    throw new Error('working_checkpoint_revision_invalid');
}
export class InMemoryWorkingCheckpointStore implements WorkingCheckpointStore {
  private readonly records = new Map<
    string,
    { revision: number; checkpoint: WorkingStateCheckpoint | null }
  >();
  private key(scope: WorkingCheckpointScope, runId: string) {
    return JSON.stringify([scope.tenantId, scope.workspaceId, runId]);
  }
  async load(scope: WorkingCheckpointScope, runId: string) {
    const record = this.records.get(this.key(scope, runId));
    return record?.checkpoint
      ? { revision: record.revision, checkpoint: structuredClone(record.checkpoint) }
      : null;
  }
  async save(
    scope: WorkingCheckpointScope,
    value: WorkingStateCheckpoint,
    expectedRevision: number
  ): Promise<WorkingCheckpointWrite> {
    const checkpoint = readWorkingCheckpoint(value);
    assertWorkingCheckpointScope(scope, checkpoint);
    assertWorkingCheckpointRevision(expectedRevision);
    const key = this.key(scope, checkpoint.runId),
      current = this.records.get(key);
    if (current?.checkpoint?.digest === checkpoint.digest)
      return {
        outcome: 'replayed',
        record: { revision: current.revision, checkpoint: structuredClone(current.checkpoint) }
      };
    if ((current?.checkpoint ? current.revision : 0) !== expectedRevision)
      return { outcome: 'conflict' };
    const record = { revision: (current?.revision ?? 0) + 1, checkpoint };
    this.records.set(key, record);
    return { outcome: 'written', record: structuredClone(record) };
  }
  async remove(scope: WorkingCheckpointScope, runId: string, expectedRevision: number) {
    assertWorkingCheckpointRevision(expectedRevision);
    const key = this.key(scope, runId),
      current = this.records.get(key);
    if (!current?.checkpoint || current.revision !== expectedRevision) return false;
    this.records.set(key, { revision: current.revision + 1, checkpoint: null });
    return true;
  }
}

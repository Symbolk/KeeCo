import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import type { ActionReceipt, SemanticAction } from '@keeco/interaction-contracts';
import type { OperationClaim, OperationRecord } from './store.js';
import type { InteractionStore } from './store.js';
import type { EnqueueResult } from './store.js';
import type { Provider, TrustedExecutionEnvelope, ValidatedAction } from './provider.js';

/**
 * Operation controller (WP03, design §9.3) — the queue discipline between
 * the run ledger and providers.
 *
 * Submit path: dedupe by (authorityDomain, nodeId, invocationId) bound to one
 * args digest — same key + same digest is idempotent, same key + different
 * digest is a protocol violation (A10).
 *
 * Dispatch path: claim (pre-dispatch recheck in the claim transaction) →
 * `executing` marker written BEFORE the provider call → receipt settles, or
 * the crash window between marker and receipt leaves the operation in a
 * state recovery must resolve from node-journal evidence (A09) — the marker
 * IS the proof that an effect was possible.
 */
export interface OperationControllerDeps {
  store: InteractionStore;
  provider: Provider;
  newId?: () => string;
}

/** Canonical digest over the validated action (bound into the queue row). */
export function actionArgsDigest(action: SemanticAction): string {
  const hash = createHash('sha256');
  hash.update(JSON.stringify(action));
  return hash.digest('hex');
}

export interface SubmitInput {
  authorityDomain: string;
  nodeId: string;
  invocationId: string;
  runId: string;
  resourceId: string;
  leaseId: string;
  action: SemanticAction;
  kind?: 'action' | 'wait' | 'close';
  deadlineMs: number;
}

/** Authority facts the execution plane supplies per dispatch (§8 envelope). */
export interface DispatchContext {
  accountId: string;
  policyRevision: string;
  grantRef: string;
}

export type DispatchOutcome =
  | { outcome: 'settled'; operation: OperationRecord }
  | { outcome: 'stalled'; reason: string }
  | { outcome: 'empty' }
  | { outcome: 'halted'; phase: 'claimed' | 'executing'; operation: OperationRecord }
  | { outcome: 'digest-mismatch'; operation: OperationRecord };

export class OperationController {
  private readonly store: InteractionStore;
  private readonly provider: Provider;
  private readonly newId: () => string;

  constructor(deps: OperationControllerDeps) {
    this.store = deps.store;
    this.provider = deps.provider;
    this.newId = deps.newId ?? newEntityId;
  }

  async submit(input: SubmitInput): Promise<EnqueueResult> {
    return this.store.enqueueOperation({
      operationId: this.newId(),
      authorityDomain: input.authorityDomain,
      nodeId: input.nodeId,
      invocationId: input.invocationId,
      runId: input.runId,
      resourceId: input.resourceId,
      leaseId: input.leaseId,
      argsDigest: actionArgsDigest(input.action),
      kind: input.kind ?? 'action',
      deadlineAt: new Date(Date.now() + input.deadlineMs),
      now: new Date()
    });
  }

  /**
   * One dispatch cycle. `haltAfter` exists for crash-window tests and for
   * graceful shutdown mid-cycle: it stops exactly where a crash would, with
   * the durable markers already written.
   */
  async dispatchOne(
    resourceId: string,
    input: {
      workerId: string;
      context: DispatchContext;
      action: ValidatedAction;
      signal?: AbortSignal;
      haltAfter?: 'claimed' | 'executing';
    }
  ): Promise<DispatchOutcome> {
    const claim = await this.store.claimNextOperation(resourceId, {
      workerId: input.workerId,
      now: new Date()
    });
    if (claim === null) return { outcome: 'empty' };
    if ('stalled' in claim) return { outcome: 'stalled', reason: claim.stalled };
    const digest = actionArgsDigest(input.action.action);
    if (digest !== claim.operation.argsDigest) {
      await this.store.archiveOperation(claim.operation.id, 'digest-mismatch', new Date());
      const archived = await this.store.getOperation(claim.operation.id);
      return { outcome: 'digest-mismatch', operation: archived ?? claim.operation };
    }
    if (input.haltAfter === 'claimed')
      return { outcome: 'halted', phase: 'claimed', operation: claim.operation };

    const marked = await this.store.markExecuting(claim.operation.id, new Date());
    if (!marked) return { outcome: 'stalled', reason: 'claim-lost' };
    if (input.haltAfter === 'executing') {
      const halted = await this.store.getOperation(claim.operation.id);
      return { outcome: 'halted', phase: 'executing', operation: halted ?? claim.operation };
    }

    const receipt = await this.provider.act(
      input.action,
      this.envelope(claim, input.context, digest),
      input.signal ?? new AbortController().signal
    );
    if (receipt.execution === 'unknown') {
      const uncertain = await this.store.markUnknown(
        claim.operation.id,
        'provider-effect-unknown',
        new Date()
      );
      return { outcome: 'settled', operation: { ...(uncertain ?? claim.operation), receipt } };
    }
    const settled = await this.store.settleOperation({
      operationId: claim.operation.id,
      receipt,
      now: new Date()
    });
    await this.store.appendResourceEvent(
      claim.resource.id,
      {
        type: 'operation.settled',
        payload: { operationId: claim.operation.id, outcome: settled.outcome }
      },
      new Date()
    );
    if (settled.outcome === 'archived') return { outcome: 'stalled', reason: settled.reason };
    return { outcome: 'settled', operation: settled.operation };
  }

  /**
   * Stop (§9.4): tombstone FIRST in its own transaction, then revoke the
   * live lease. Returns the in-flight operation ids — reported honestly as
   * unconfirmed, never rewritten to "not executed".
   */
  async stop(
    resourceId: string,
    reason: string
  ): Promise<{
    tombstoneId: string;
    inFlight: Array<{ operationId: string; state: string }>;
  }> {
    const tombstone = await this.store.writeTombstone({
      tombstoneId: this.newId(),
      resourceId,
      reason: `stop:${reason}`,
      now: new Date()
    });
    const active = (await this.store.listActiveLeases()).find(
      (lease) => lease.resourceId === resourceId
    );
    if (active) await this.store.revokeLease({ leaseId: active.id, reason, now: new Date() });
    const inFlight = (
      await this.store.listOperations({
        resourceId,
        states: ['dispatched', 'executing', 'awaiting_verification']
      })
    ).map((operation) => ({ operationId: operation.id, state: operation.state }));
    await this.store.appendResourceEvent(
      resourceId,
      { type: 'resource.stopped', payload: { reason, inFlight: inFlight.length } },
      new Date()
    );
    return { tombstoneId: tombstone.id, inFlight };
  }

  /** Pause: tombstone + mode change, lease stays with its holder. */
  async pause(resourceId: string): Promise<void> {
    const active = (await this.store.listActiveLeases()).find(
      (lease) => lease.resourceId === resourceId
    );
    await this.store.writeTombstone({
      tombstoneId: this.newId(),
      resourceId,
      leaseId: active?.id ?? null,
      reason: 'pause',
      now: new Date()
    });
    if (active) await this.store.pauseLease({ leaseId: active.id, now: new Date() });
  }

  private envelope(
    claim: OperationClaim,
    context: DispatchContext,
    digest: string
  ): TrustedExecutionEnvelope {
    return {
      invocationId: claim.operation.invocationId,
      operationId: claim.operation.id,
      accountId: context.accountId,
      runId: claim.operation.runId,
      binding: {
        resourceId: claim.resource.id,
        activationId: claim.activation.id,
        generation: Number(claim.activation.generation),
        nodeId: claim.resource.nodeId,
        providerId: claim.resource.launchSpec.providerId,
        providerVersion: claim.resource.launchSpec.providerVersion
      },
      leaseId: claim.lease.id,
      fence: Number(claim.operation.fence),
      argsDigest: digest,
      policyRevision: context.policyRevision,
      deadline: claim.operation.deadlineAt,
      grantRef: context.grantRef
    };
  }
}

/** Minimal receipt helper for scripted providers and tests. */
export function actionReceipt(
  operationId: string,
  patch: Partial<ActionReceipt> = {}
): ActionReceipt {
  return {
    operationId,
    execution: 'completed',
    effect: 'none',
    verification: 'not_checked',
    attachmentIds: [],
    ...patch
  };
}

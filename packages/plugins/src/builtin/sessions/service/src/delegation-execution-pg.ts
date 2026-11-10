/**
 * EC-06b cloud/PG twin of the target-side execution binding — the same
 * `RemoteDelegationExecutionPort` contract as the personal binding
 * (delegation-execution-agentrun.ts), with the two facts a multi-tenant
 * target must supply and a single-host personal target need not:
 *
 *  1. SUBJECT (主体来源) — every inbound order executes under a PROVEN
 *     principal resolved by the composition from the target's own
 *     authenticated facts (A02's paired-device authorization → owner user,
 *     or the host session). The order itself carries no identity (only a
 *     tenant), so the twin refuses rather than invent one: `null` is a
 *     durable `authority_ceiling` refusal, a throwing source is a transient
 *     `unavailable` the recovery pass re-drives. That lands the run in the
 *     order's tenant/workspace through AgentRunService's principal scope and
 *     folds the subject into the run's idempotency identity (E01).
 *
 *  2. BUDGET (R24) — an order naming a reservation is verified against the
 *     SAME quota ledger the initiator reserved against (A03's
 *     PgBudgetReservations, structurally a DelegationBudgetLedgerPort):
 *     funded → submit; unprepared → durable `budget_unprepared` reject;
 *     ledger unreadable → `unavailable` (order stays `received`, recovery
 *     re-drives; never accept, never durably reject, on unknown).
 *
 * The facade verifies the reference BEFORE submit when its `budget` option
 * is wired; this twin is the second wall at the execution boundary with the
 * SAME single ledger (one exact-identity lookup, idempotent — not a second
 * authority and not a second engine). Wiring the ledger here is REQUIRED on
 * the cloud target precisely because a composition that forgets it would
 * stall every referenced order as an unanswerable admission.
 *
 * Everything else (R01 same key ⇒ same run, deadline anchoring, cancel
 * retries, R08 extension, result reads) is the shared binding: this file
 * adds no second implementation of those semantics.
 */
import type { AgentRunService, RunStore } from '@keeco/agent-runtime';
import type { DelegationBudgetLedgerPort } from './delegation-budget-ledger.js';
import { verifyDelegationBudget } from './delegation-budget-ledger.js';
import {
  createAgentRunDelegationExecution,
  type DelegationExecutionPrincipalSource
} from './delegation-execution-agentrun.js';
import type { RemoteDelegationExecutionPort } from './delegation-remote.js';

export interface PgDelegationExecutionOptions {
  /** The target's run service composed over PgRunStore (app.ts's run host). */
  readonly service: Pick<AgentRunService, 'submit'>;
  /** PgRunStore (or its structural equivalent) — getRun/cancelRun and the
   *  optional extendRunBudget gate R08 exactly as on the personal store. */
  readonly store: Pick<RunStore, 'getRun' | 'cancelRun' | 'extendRunBudget'>;
  /** REQUIRED on the cloud twin: the run principal for an inbound order. */
  readonly principalFor: DelegationExecutionPrincipalSource;
  /** REQUIRED: the quota ledger the initiator's reservation lives in. */
  readonly budget: DelegationBudgetLedgerPort;
  readonly onSubmitted?: (runId: string) => void;
  readonly now?: () => Date;
  readonly cancelRetries?: number;
  readonly extendRetries?: number;
}

export function createPgDelegationExecution(
  options: PgDelegationExecutionOptions
): RemoteDelegationExecutionPort {
  const base = createAgentRunDelegationExecution({
    service: options.service,
    store: options.store,
    principalFor: options.principalFor,
    ...(options.onSubmitted ? { onSubmitted: options.onSubmitted } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.cancelRetries !== undefined ? { cancelRetries: options.cancelRetries } : {}),
    ...(options.extendRetries !== undefined ? { extendRetries: options.extendRetries } : {})
  });
  return {
    ...base,
    async submit(order) {
      if (order.budgetReference !== null) {
        let verification: 'funded' | 'unprepared';
        try {
          verification = await verifyDelegationBudget(
            options.budget,
            order.tenantId,
            order.budgetReference
          );
        } catch {
          // Unknown is transient: the order stays `received` for recovery.
          return { outcome: 'unavailable' };
        }
        // Affirmative: a settled or never-created reservation cannot fund
        // this execution, and the refusal is durable at the facade.
        if (verification === 'unprepared')
          return { outcome: 'refused', reason: 'budget_unprepared' };
      }
      return base.submit(order);
    }
  };
}

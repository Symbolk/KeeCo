import type { CallRecord, RunRecord } from '../domain/state.js';
import type { CreateCallInput, RunStore } from '../store/port.js';
import { GraphDriver, type GraphNodeRequest, type GraphNodeReceipt } from './driver.js';
import { GRAPH_DRIVER_VERSION, GraphDriverError, type GraphDriverState } from './driver-state.js';
import type { GraphPlan } from './plan-types.js';
import { encodeGraphValue, type GraphValue } from './value.js';

/** Trusted application composition. load must verify the run's sealed graph
 * artifact; null means a legacy loop run, never a missing graph dependency.
 * prepare resolves actual capabilities/model pins; it cannot grant authority.
 * Existing dispatch revalidation and target admission still govern every call. */
export interface GraphExecutionPort {
  load(run: RunRecord): Promise<{ plan: GraphPlan; input: GraphValue } | null>;
  prepare(
    request: GraphNodeRequest,
    run: RunRecord
  ): Promise<Omit<CreateCallInput, 'callId' | 'runId' | 'idempotencyKey' | 'now'>>;
  decode(
    request: GraphNodeRequest,
    call: CallRecord,
    run: RunRecord
  ): { outputs: GraphValue; port: string };
}

export function hasGraphDriverState(state: unknown): boolean {
  return (
    state !== null &&
    typeof state === 'object' &&
    Object.getOwnPropertyDescriptor(state, 'version')?.value === GRAPH_DRIVER_VERSION
  );
}

/** Persistence adapter for the same Run/Call ledger; it owns no dispatcher,
 * in-memory execution state, credentials, Cordis lifecycle or separate queues. */
export class GraphRunDriver {
  constructor(
    private readonly options: {
      store: RunStore;
      execution: GraphExecutionPort;
      now: () => Date;
      makeId: (prefix: string) => string;
    }
  ) {}

  async initialize(run: RunRecord): Promise<boolean> {
    const loaded = await this.options.execution.load(run);
    if (!loaded) return false;
    this.checkBinding(run, loaded.plan);
    const driver = new GraphDriver(loaded.plan);
    const state = driver.initial({
      runId: run.id,
      generation: run.leaseGeneration,
      value: loaded.input
    });
    const result = await this.options.store.commitDriver({
      runId: run.id,
      expectedVersion: run.driverVersion,
      expectedGeneration: run.leaseGeneration,
      patch: {
        status: 'running',
        driverState: state,
        event: {
          type: 'run.started',
          payload: { driver: GRAPH_DRIVER_VERSION, planDigest: state.planDigest }
        }
      },
      calls: [],
      checkpoint: { id: this.options.makeId('cp'), reason: 'initial' },
      now: this.options.now()
    });
    if (result.outcome === 'committed') await this.step(run.id);
    return true;
  }

  async step(runId: string): Promise<void> {
    const { store, execution, makeId, now } = this.options;
    for (let guard = 0; guard < 64; guard++) {
      const run = await store.getRun(runId);
      if (
        !run ||
        run.status !== 'running' ||
        run.barrier.active ||
        !hasGraphDriverState(run.driverState)
      )
        return;
      const loaded = await execution.load(run);
      if (!loaded)
        throw new GraphDriverError(
          'graph_state_invalid',
          'A persisted graph requires its sealed plan'
        );
      const driver = new GraphDriver(loaded.plan);
      this.checkBinding(run, loaded.plan);
      let state = driver.rebase(run.driverState, run.leaseGeneration);
      if (state.runId !== run.id)
        throw new GraphDriverError(
          'graph_state_invalid',
          'Graph checkpoint belongs to another run'
        );
      let changed = (run.driverState as GraphDriverState).generation !== state.generation;
      let checkpointName: string | null = null;
      const calls = await store.listCalls(runId);
      const graphWallTime = loaded.plan.definition.graph.limits.maxWallTimeSeconds;
      const deadline = Math.min(
        run.budget.runDeadlineMs,
        graphWallTime > 0 ? graphWallTime * 1000 : Infinity
      );
      if (now().getTime() - run.createdAt.getTime() >= deadline) {
        // An in-flight effect still needs its receipt/lease recovery. Do not
        // label it failed or retry it merely because the graph deadline elapsed.
        if (
          calls.some(
            (call) => call.generation === run.leaseGeneration && call.status === 'dispatched'
          )
        )
          return;
        state.status = 'failed';
        state.ready = [];
        state.failures.push({
          nodeId: loaded.plan.entryNodeId,
          path: [],
          code: 'graph_deadline',
          message: 'Graph execution deadline exceeded'
        });
        await store.commitDriver({
          runId,
          expectedVersion: run.driverVersion,
          expectedGeneration: run.leaseGeneration,
          patch: {
            driverState: state,
            status: 'failed',
            failure: { code: 'budget_exhausted', message: 'Graph execution deadline exceeded' },
            event: { type: 'run.failed', payload: { code: 'budget_exhausted' } }
          },
          calls: [],
          now: now()
        });
        return;
      }
      // A receipt may have committed before the advancing process died.
      // Reconstruct continuation from exact key+generation, never node ID alone.
      const pending = driver.pendingRequests(state);
      const settled = pending
        .map((request) => ({
          request,
          call: calls.find(
            (call) => call.idempotencyKey === request.key && call.generation === run.leaseGeneration
          )
        }))
        .find(({ call }) => call && ['succeeded', 'failed', 'unknown'].includes(call.status));
      try {
        if (settled?.call) {
          const { request, call } = settled;
          const identity = {
            key: request.key,
            runId: run.id,
            generation: run.leaseGeneration,
            planDigest: state.planDigest
          };
          let receipt: GraphNodeReceipt;
          if (call.status === 'succeeded') {
            try {
              receipt = {
                ...identity,
                outcome: 'succeeded',
                ...execution.decode(request, call, run)
              };
            } catch (error) {
              receipt = {
                ...identity,
                outcome: 'failed',
                code: 'graph_receipt_invalid',
                message:
                  error instanceof Error ? error.message : 'Graph receipt could not be decoded'
              };
            }
          } else if (call.status === 'unknown')
            receipt = {
              ...identity,
              outcome: 'unknown',
              code: call.error?.code ?? 'graph_call_failed',
              message: call.error?.message ?? 'Graph call failed'
            };
          else
            receipt = {
              ...identity,
              outcome: 'failed',
              code: call.error?.code ?? 'graph_call_failed',
              message: call.error?.message ?? 'Graph call failed',
              retryable:
                (call.sideEffect === 'none' || call.sideEffect === 'idempotent') &&
                request.attempt + call.attemptCount <= run.budget.maxAttemptsPerCall,
              attempts: Math.max(1, call.attemptCount)
            };
          state = driver.accept(state, receipt).state;
          changed = true;
        } else if (state.ready.length) {
          const advanced = driver.advance(state);
          state = advanced.state;
          changed = advanced.changed || changed;
          checkpointName = advanced.checkpointName;
        }
      } catch (error) {
        if (!(error instanceof GraphDriverError) || error.code !== 'graph_state_budget')
          throw error;
        // Keep the last bounded checkpoint state and the real call receipts.
        // Terminate the Run so recovery cannot repeat an unpersistable step.
        await store.commitDriver({
          runId,
          expectedVersion: run.driverVersion,
          expectedGeneration: run.leaseGeneration,
          patch: {
            status: 'failed',
            failure: { code: 'budget_exhausted', message: 'Graph state storage budget exceeded' },
            event: { type: 'run.failed', payload: { code: 'graph_state_budget' } }
          },
          calls: [],
          now: now()
        });
        return;
      }
      const missing = driver
        .pendingRequests(state)
        .filter(
          (request) =>
            !calls.some(
              (call) =>
                call.idempotencyKey === request.key && call.generation === run.leaseGeneration
            )
        );
      const intents: CreateCallInput[] = [];
      for (const request of missing) {
        const prepared = await execution.prepare(request, run);
        const nodeTimeout = request.node.failurePolicy.timeoutSeconds;
        const timeoutAt =
          nodeTimeout && nodeTimeout > 0 ? new Date(now().getTime() + nodeTimeout * 1000) : null;
        const deadlineAt = new Date(
          Math.min(
            run.createdAt.getTime() + deadline,
            prepared.deadlineAt?.getTime() ?? Infinity,
            timeoutAt?.getTime() ?? Infinity
          )
        );
        intents.push({
          ...prepared,
          deadlineAt,
          callId: makeId('call'),
          runId,
          now: now(),
          idempotencyKey: request.key,
          input: {
            ...prepared.input,
            graphRequest: {
              version: GRAPH_DRIVER_VERSION,
              key: request.key,
              attempt: request.attempt,
              planDigest: request.planDigest,
              nodeId: request.node.id,
              maxAttempts: Math.max(
                1,
                Math.min(
                  run.budget.maxAttemptsPerCall - request.attempt + 1,
                  Math.max(1, request.node.failurePolicy.maxAttempts ?? 1) - request.attempt + 1
                )
              ),
              path: request.path
            }
          }
        });
      }
      if (!changed && !intents.length) return;
      const terminal =
        state.status === 'succeeded'
          ? {
              status: 'succeeded' as const,
              output: encodeGraphValue(state.output!),
              event: {
                type: 'run.succeeded',
                payload: { driver: GRAPH_DRIVER_VERSION, planDigest: state.planDigest }
              }
            }
          : state.status === 'failed'
            ? {
                status: 'failed' as const,
                failure: {
                  code:
                    state.failures.at(-1)?.code === 'unknown_side_effect'
                      ? ('unknown_side_effect' as const)
                      : ('internal_error' as const),
                  message: state.failures.at(-1)?.message ?? 'Graph execution failed'
                },
                event: {
                  type: 'run.failed',
                  payload: { driver: GRAPH_DRIVER_VERSION, failures: state.failures }
                }
              }
            : {};
      const result = await store.commitDriver({
        runId,
        expectedVersion: run.driverVersion,
        expectedGeneration: run.leaseGeneration,
        patch: { driverState: state, ...terminal },
        calls: intents,
        ...(checkpointName !== null
          ? { checkpoint: { id: makeId('cp'), reason: checkpointName } }
          : {}),
        now: now()
      });
      if (result.outcome === 'rejected') {
        if (
          result.reason === 'version-conflict' ||
          result.reason === 'generation-conflict' ||
          result.reason === 'duplicate'
        )
          continue;
        if (result.reason === 'budget')
          await store.commitDriver({
            runId,
            expectedVersion: run.driverVersion,
            expectedGeneration: run.leaseGeneration,
            patch: {
              status: 'failed',
              failure: {
                code: 'budget_exhausted',
                message: 'Graph call batch exceeds the run budget'
              },
              event: { type: 'run.failed', payload: { code: 'budget_exhausted' } }
            },
            calls: [],
            now: now()
          });
        return;
      }
      if (state.status !== 'running') return;
    }
  }

  private checkBinding(run: RunRecord, plan: GraphPlan): void {
    if (
      run.binding &&
      (!run.binding.graph ||
        run.binding.graph.planDigest !== plan.digest ||
        run.binding.graph.definitionDigest !== plan.definitionDigest)
    )
      throw new GraphDriverError(
        'graph_state_invalid',
        'Graph plan differs from the sealed execution binding'
      );
  }
}

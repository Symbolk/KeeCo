import type { EvaluationProgressView } from '@keeco/contracts';
import { runSkillBenchmark, skillBenchmarkRunnerDigest } from './skill-runner.js';
import { newEntityId } from '@keeco/ids';
import { Service, type Context, type Plugin } from '@keeco/cordis';
import { BenchmarkRegistry } from './registry.js';
import {
  EvaluationError,
  evaluationDigest as digest,
  type EvaluationPort,
  type EvaluationStore,
  type EvaluationRequest,
  type EvaluationEvidence,
  type TrialRecord,
  type EvaluationTrial
} from './types.js';
export class EvaluationService implements EvaluationPort {
  constructor(
    readonly registry: BenchmarkRegistry,
    readonly store: EvaluationStore
  ) {}
  async catalog() {
    const plans = [];
    for (const contribution of this.registry.list())
      for (const draft of await contribution.resolve()) {
        const value = {
          ...draft,
          runnerDigest: skillBenchmarkRunnerDigest,
          benchmark: contribution.key,
          pin: contribution.pin
        };
        if (
          !value.tasks.some((t) => t.purpose === 'development') ||
          !value.tasks.some((t) => t.purpose === 'final') ||
          new Set(value.tasks.map((t) => t.digest)).size !== value.tasks.length
        )
          throw new EvaluationError('evaluation_partitions_invalid');
        plans.push(await this.store.plan({ ...value, id: newEntityId(), digest: digest(value) }));
      }
    return plans;
  }
  async plan(id: string) {
    const plan = await this.store.getPlan(id);
    if (!plan) throw new EvaluationError('evaluation_plan_not_found');
    await this.registry.ensure(plan.benchmark, plan.pin);
    return plan;
  }
  async evaluate(input: EvaluationRequest): Promise<EvaluationEvidence> {
    const startedAt = new Date().toISOString();
    let progress: EvaluationProgressView = {
      phase: 'preparing',
      purpose: input.purpose,
      role: input.role ?? (input.candidate.mode === 'no-skill' ? 'no-skill' : 'candidate'),
      completed: 0,
      total:
        input.plan.tasks.filter((t) => t.purpose === input.purpose).length * input.plan.repeats,
      startedAt,
      updatedAt: startedAt
    };
    const report = async (change: Partial<EvaluationProgressView>) => {
      progress = { ...progress, ...change, updatedAt: new Date().toISOString() };
      await input.onProgress?.(structuredClone(progress));
    };
    try {
      await report({});
      const evidence = await this.evaluateRun(input, report);
      await report({
        phase: 'completed',
        finishedAt: new Date().toISOString(),
        passed: evidence.passed
      });
      return evidence;
    } catch (error) {
      const timeout = error instanceof Error && error.name === 'TimeoutError';
      const cancelled = input.signal.aborted && !timeout;
      const errorCode = timeout
        ? 'evaluation_deadline_exhausted'
        : cancelled
          ? 'evaluation_cancelled'
          : error instanceof Error &&
              'code' in error &&
              typeof error.code === 'string' &&
              /^[a-z][a-z0-9_]{0,100}$/.test(error.code)
            ? error.code
            : 'evaluation_execution_failed';
      await report({
        phase: cancelled ? 'cancelled' : 'failed',
        stoppedAtPhase: progress.phase,
        errorCode,
        finishedAt: new Date().toISOString()
      });
      throw error;
    }
  }
  private async evaluateRun(
    input: EvaluationRequest,
    report: (change: Partial<EvaluationProgressView>) => Promise<void>
  ): Promise<EvaluationEvidence> {
    const plan = await this.plan(input.plan.id);
    if (digest(plan) !== digest(input.plan)) throw new EvaluationError('evaluation_plan_changed');
    if (plan.runnerDigest !== skillBenchmarkRunnerDigest)
      throw new EvaluationError('evaluation_runner_version_unavailable');
    const bench = await this.registry.ensure(plan.benchmark, plan.pin);
    const remaining =
      (await this.store.deadline(input.parentId, plan.digest, plan.budget.maxWallTimeMs)) -
      Date.now();
    if (remaining <= 0) throw new EvaluationError('evaluation_deadline_exhausted');
    const controller = new AbortController();
    const signal = AbortSignal.any([
      input.signal,
      controller.signal,
      AbortSignal.timeout(remaining)
    ]);
    const alive = async () => {
      signal.throwIfAborted();
      await input.authorize();
      await this.registry.ensure(plan.benchmark, plan.pin);
    };
    await alive();
    await bench.preflight(plan);
    const tasks = plan.tasks.filter((t) => t.purpose === input.purpose);
    if (input.purpose === 'final') {
      if (!input.finalCandidates?.includes(input.candidate.digest))
        throw new EvaluationError('evaluation_final_selection_required');
      await this.store.claimFinal(
        input.actor,
        input.lineageId,
        tasks.map((t) => t.digest),
        input.parentId,
        input.finalCandidates
      );
    }
    if (input.purpose === 'development')
      await this.store.exposeDevelopment(
        input.actor,
        tasks.map((t) => t.digest),
        input.parentId,
        input.lineageId
      );
    let polling = false;
    const timer = setInterval(() => {
      if (!polling) {
        polling = true;
        void alive()
          .catch((error) => controller.abort(error))
          .finally(() => {
            polling = false;
          });
      }
    }, 500);
    timer.unref();
    try {
      const trials: EvaluationTrial[] = [];
      for (const task of tasks)
        for (let repeat = 0; repeat < plan.repeats; repeat++) {
          await alive();
          await report({ phase: 'preparing', taskKey: task.key, repeat, completed: trials.length });
          const key = digest({
            actor: input.actor,
            parentId: input.parentId,
            plan: plan.digest,
            candidate: input.candidate,
            task,
            repeat
          });
          const admission = await this.store.begin(
            {
              id: newEntityId(),
              key,
              actor: input.actor,
              parentId: input.parentId,
              planDigest: plan.digest,
              status: 'running'
            },
            plan.budget.maxTrials
          );
          const record: TrialRecord = admission.record;
          if (!admission.fresh) {
            if (record.status !== 'completed' || !record.evidence)
              throw new EvaluationError('evaluation_interrupted_no_replay');
            trials.push(record.evidence);
            await report({ completed: trials.length });
            continue;
          }
          const start = performance.now();
          let calls = 0;
          try {
            const result = await bench.executeTrial({
              onPhase: async (phase) => {
                await alive();
                await report({ phase });
              },
              runCandidate: runSkillBenchmark,
              executionId: record.id,
              task,
              candidate: input.candidate,
              signal,
              maxCalls: plan.budget.maxCallsPerTrial,
              authorize: alive,
              call: async (instructions, prompt) => {
                await alive();
                if (++calls > plan.budget.maxCallsPerTrial)
                  throw new EvaluationError('evaluation_trial_budget_exhausted');
                await this.store.reserveCall(record, plan.budget.maxModelCalls);
                return input.call(instructions, prompt, signal);
              }
            });
            await alive();
            if (
              !Number.isFinite(result.reward) ||
              result.reward < 0 ||
              result.reward > 1 ||
              result.passed !== (result.reward === 1) ||
              !result.artifacts.length ||
              !result.modelFingerprint ||
              !Number.isSafeInteger(result.totalTokens) ||
              result.totalTokens < 0
            )
              throw new EvaluationError('evaluation_native_evidence_invalid');
            await this.store.lockEnvironment(
              input.parentId,
              plan.digest,
              task.digest,
              digest({
                environment: result.environment,
                runtime: result.runtime,
                model: result.modelFingerprint
              })
            );
            record.evidence = {
              ...result,
              id: record.id,
              taskKey: task.key,
              taskDigest: task.digest,
              repeat,
              latencyMs: Math.round(performance.now() - start)
            };
            record.status = 'completed';
            await this.store.finish(record);
            trials.push(record.evidence);
          } catch (error) {
            record.status = 'failed';
            record.error =
              error instanceof EvaluationError ? error.code : 'evaluation_execution_failed';
            await this.store.finish(record);
            throw error;
          }
          // A failed UI checkpoint cannot turn a known completed trial into an
          // unknown outcome or cause it to execute again on recovery.
          await report({ completed: trials.length });
        }
      if (new Set(trials.map((t) => t.modelFingerprint)).size !== 1)
        throw new EvaluationError('evaluation_model_drift');
      const score = trials.reduce((sum, t) => sum + t.reward, 0) / trials.length;
      const evidence = {
        id: newEntityId(),
        parentId: input.parentId,
        planId: plan.id,
        planDigest: plan.digest,
        candidateDigest: input.candidate.digest,
        snapshotDigest: input.candidate.snapshotDigest,
        purpose: input.purpose,
        trials,
        score,
        passed: score >= plan.minimumScore,
        environmentDigest: digest({
          pin: plan.pin,
          tasks: plan.tasks,
          runtime: [...new Set(trials.map((t) => t.runtime))],
          model: trials[0]!.modelFingerprint
        })
      };
      return { ...evidence, digest: digest(evidence) };
    } catch (error) {
      throw signal.aborted ? signal.reason : error;
    } finally {
      clearInterval(timer);
    }
  }
  developmentFeedback(evidence: EvaluationEvidence) {
    if (evidence.purpose !== 'development')
      throw new EvaluationError('evaluation_final_feedback_forbidden');
    return {
      benchmark: evidence.planId,
      score: evidence.score,
      failures: evidence.trials
        .filter((t) => !t.passed)
        .map((t) => ({
          taskKey: t.taskKey,
          reward: t.reward,
          ...(t.diagnostics ? { checks: t.diagnostics } : {})
        }))
    };
  }
  verifyEvidence: EvaluationPort['verifyEvidence'] = (plan, candidate, evidence) => {
    const { digest: signature, ...body } = evidence;
    const tasks = plan.tasks.filter((t) => t.purpose === evidence.purpose);
    if (
      digest(body) !== signature ||
      evidence.planId !== plan.id ||
      evidence.planDigest !== plan.digest ||
      evidence.candidateDigest !== candidate.digest ||
      evidence.snapshotDigest !== candidate.snapshotDigest ||
      evidence.trials.length !== tasks.length * plan.repeats ||
      tasks.some((t) =>
        Array.from({ length: plan.repeats }, (_, i) => i).some(
          (r) =>
            evidence.trials.filter((v) => v.taskDigest === t.digest && v.repeat === r).length !== 1
        )
      )
    )
      throw new EvaluationError('evaluation_evidence_mismatch');
  };
}
declare module '@keeco/cordis' {
  interface Context {
    evaluation: EvaluationHost;
  }
}
export class EvaluationHost extends Service {
  constructor(
    ctx: Context,
    readonly service: EvaluationService
  ) {
    super(ctx, 'evaluation');
  }
}
export function createEvaluationPlugin(service: EvaluationService): Plugin.Object {
  return {
    name: 'keeco-evaluation',
    inject: ['benchmarkRegistry'],
    apply(ctx) {
      new EvaluationHost(ctx, service);
    }
  };
}

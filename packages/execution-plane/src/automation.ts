import type { BoundSessionEntry } from './session-entry.js';
import type { Pool } from 'pg';
import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import { runSubmitSchema, type ToolApprovalMode } from '@keeco/contracts';
import {
  AgentPlatformError,
  isGraphAgentSpec,
  type AgentLifecycleService
} from '@keeco/plugins/builtin/agents';
import {
  AgentRunService,
  isBindingIntact,
  type ExecutionBinding,
  type ExecutionPrincipal,
  type RunRecord,
  type RunStore,
  type SubmissionResolver
} from '@keeco/agent-runtime';
import {
  AutomationAdmissionRefused,
  AutomationError,
  type ResolveAutomationResources,
  digest,
  type AutomationExecutionPort,
  type AutomationRun,
  type AutomationWork,
  type TaskDefinition
} from '@keeco/automation';

export const automationApprovalMode = (
  permission: TaskDefinition['permission']
): ToolApprovalMode =>
  ({
    request_approval: 'always_ask',
    auto_approve: 'on_demand',
    full_access: 'full_access',
    scoped_research: 'full_access'
  })[permission] as ToolApprovalMode;

const preparationSchema = z.strictObject({
  schema: z.literal('automation-native/v1'),
  occurrenceDigest: z.string(),
  submission: runSubmitSchema,
  binding: z.custom<ExecutionBinding>((value) => {
    try {
      return (
        typeof value === 'object' && value !== null && isBindingIntact(value as ExecutionBinding)
      );
    } catch {
      return false;
    }
  })
});
const keyOf = (work: AutomationWork) => `automation:${work.run.id}`;
/**
 * B08: the execution's trigger provenance derives from the task definition's
 * `source`, never a hardcoded constant — user-authored tasks keep the legacy
 * 'schedule' (existing rows unchanged), while conversation- and agent-authored
 * schedules record who authored them. agent_executions.trigger_kind carries no
 * CHECK constraint (0063), so no migration widens anything.
 */
export const automationTriggerKind = (source: TaskDefinition['source']): string =>
  source === 'agent_authored'
    ? 'agent_schedule'
    : source === 'conversation'
      ? 'conversation_schedule'
      : 'schedule';
const occurrenceDigest = (work: AutomationWork) =>
  digest({
    id: work.run.id,
    tenantId: work.run.tenantId,
    ownerUserId: work.run.ownerUserId,
    taskId: work.run.taskId,
    scheduledAt: work.run.scheduledAt,
    input: work.input
  });

export interface AutomationExecutionRecord {
  id: string;
  tenantId: string;
  ownerUserId: string;
  nativeRunId: string;
  workspaceId: string;
}
export interface AutomationExecutionRecords {
  record(work: AutomationWork, run: RunRecord, agent: ExecutionBinding['agent']): Promise<string>;
  get(tenantId: string, occurrenceId: string): Promise<AutomationExecutionRecord | null>;
}
/** PostgreSQL projection of the same native execution identity. */
export class PgAutomationExecutionRecords implements AutomationExecutionRecords {
  constructor(private readonly pool: Pool) {}
  async record(work: AutomationWork, run: RunRecord, agent: ExecutionBinding['agent']) {
    if (!agent) throw new Error('Published agent required for PostgreSQL execution projection');
    const id = newEntityId();
    await this.pool.query(
      `INSERT INTO agent_executions
       (id,tenant_id,agent_id,runtime_revision_id,runtime_revision_digest,agent_plan_digest,
        trigger_id,trigger_kind,created_by,native_run_id,automation_run_id,workspace_id,
        created_at,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$13,$8,$9,$10,$11,$12,$12)
       ON CONFLICT (automation_run_id) WHERE automation_run_id IS NOT NULL DO NOTHING`,
      [
        id,
        run.tenantId,
        agent.agentId,
        agent.revisionId,
        agent.revisionDigest,
        agent.behaviorDigest,
        work.run.taskId,
        work.run.ownerUserId,
        run.id,
        work.run.id,
        run.workspaceId,
        run.createdAt,
        automationTriggerKind(work.input.source)
      ]
    );
    const found = await this.pool.query<{
      id: string;
      tenant_id: string;
      created_by: string;
      native_run_id: string;
      workspace_id: string;
    }>(
      `SELECT id,tenant_id,created_by,native_run_id,workspace_id
         FROM agent_executions WHERE automation_run_id=$1`,
      [work.run.id]
    );
    const recorded = found.rows[0];
    if (
      found.rowCount !== 1 ||
      !recorded ||
      recorded.tenant_id !== run.tenantId ||
      recorded.created_by !== work.run.ownerUserId ||
      recorded.native_run_id !== run.id ||
      recorded.workspace_id !== run.workspaceId
    )
      throw new Error('Automation execution identity conflict');
    return recorded.id;
  }
  async get(tenantId: string, occurrenceId: string): Promise<AutomationExecutionRecord | null> {
    const row = (
      await this.pool.query<{
        id: string;
        tenant_id: string;
        created_by: string;
        native_run_id: string;
        workspace_id: string;
      }>(
        'SELECT id,tenant_id,created_by,native_run_id,workspace_id FROM agent_executions WHERE automation_run_id=$1 AND tenant_id=$2',
        [occurrenceId, tenantId]
      )
    ).rows[0];
    return row && typeof row.native_run_id === 'string' && row.native_run_id.trim()
      ? {
          id: row.id,
          tenantId: row.tenant_id,
          ownerUserId: row.created_by,
          nativeRunId: row.native_run_id,
          workspaceId: row.workspace_id
        }
      : null;
  }
}

/** Durable occurrence → native Run → legacy execution identity. No process owns this handoff. */
export class NativeAutomationExecution implements AutomationExecutionPort {
  private readonly records: AutomationExecutionRecords;
  constructor(
    private readonly options: {
      pool?: Pool;
      records?: AutomationExecutionRecords;
      sessionEntry?: () => BoundSessionEntry | null;
      ledger: RunStore;
      runs: AgentRunService;
      graphRuns?: AgentRunService | null;
      resolver: SubmissionResolver;
      resolveResources?: ResolveAutomationResources;
      lifecycle: AgentLifecycleService;
      workspaceId: string;
      onAdmitted?: () => void;
      /**
       * Second pump kick once routing and the execution record have
       * committed. The submit-time onAdmitted kick races routeRun's run row
       * lock — a claim pass landing inside that window SKIP LOCKEDs the row
       * and finds nothing, deferring dispatch to the lease tick. Kicking
       * again with no lock outstanding closes that window; single-flight
       * idempotent.
       */
      onProjected?: () => void;
      /**
       * B08 single-loop routing: called after a successful ledger submit.
       * 'bridge' → the orchestrator's DSH loop advances this run (the
       * ledger dispatch loop must exclude it via canServeRun); 'legacy' →
       * the ledger loop advances it as before; 'unrouted' → refused or
       * awaiting a matching execution owner (R09.2). Absent = always legacy.
       */
      routeRun?: (run: {
        readonly id: string;
        readonly tenantId: string;
      }) => Promise<'bridge' | 'legacy' | 'unrouted'>;
    }
  ) {
    if (Boolean(options.pool) === Boolean(options.records))
      throw new Error('Automation requires exactly one execution record authority');
    this.records = options.records ?? new PgAutomationExecutionRecords(options.pool!);
  }

  private submission(work: AutomationWork, prompt: string) {
    const parsed = runSubmitSchema.safeParse({
      idempotencyKey: keyOf(work),
      prompt,
      approvalMode: automationApprovalMode(work.input.permission),
      ...(work.input.resources && work.input.modelId
        ? { modelPreference: work.input.modelId }
        : {}),
      ...(work.input.budget ? { budget: work.input.budget } : {})
    });
    if (!parsed.success) throw new AutomationAdmissionRefused('automation_submission_invalid');
    return parsed.data;
  }

  async prepare(work: AutomationWork): Promise<Record<string, unknown>> {
    const prompt = `定时任务「${work.input.name}」已触发。现在执行这一次任务，按下列要求交付本期结果。触发时间由调度器管理。\n\n${work.input.prompt}`;
    if (work.input.resources) {
      if (
        !this.options.resolveResources ||
        work.input.agentId ||
        work.input.permission === 'scoped_research'
      )
        throw new AutomationAdmissionRefused('automation_resource_unavailable');
      const submission = this.submission(work, prompt);
      try {
        const binding = await this.options.resolveResources(
          { tenantId: work.run.tenantId, userId: work.run.ownerUserId },
          work.input.resources,
          submission
        );
        return {
          schema: 'automation-native/v1',
          occurrenceDigest: occurrenceDigest(work),
          submission,
          binding
        };
      } catch (error) {
        if (error instanceof AutomationError && error.status < 500)
          throw new AutomationAdmissionRefused(error.code);
        throw error;
      }
    }
    const principal: ExecutionPrincipal = {
      tenantId: work.run.tenantId,
      workspaceId: this.options.workspaceId,
      subject: { kind: 'user', id: work.run.ownerUserId },
      source: 'automation',
      delegatedBy: null
    };
    let installed;
    try {
      installed = await this.options.lifecycle.resolveInstalledConfig({
        tenantId: principal.tenantId,
        agentId: work.input.agentId,
        allowGraph: true
      });
    } catch (error) {
      if (error instanceof AgentPlatformError) throw new AutomationAdmissionRefused(error.code);
      throw error;
    }
    const system = installed.canonicalSpec.instructions.system.trim();
    const submission = this.submission(
      work,
      system && !isGraphAgentSpec(installed.canonicalSpec) ? `${system}\n\n${prompt}` : prompt
    );
    const result = await this.options.resolver.resolveForSubmission({
      submission,
      principal,
      scope: { tenantId: principal.tenantId, workspaceId: principal.workspaceId },
      agent: { agentId: installed.installation.agentId, installationId: installed.installation.id },
      existing: null
    });
    if (!result.ok) {
      if (result.reason === 'missing_service' || result.reason === 'unknown_capability')
        throw new Error(
          'Automation admission unavailable on this executor; leave work recoverable'
        );
      throw new AutomationAdmissionRefused(result.reason);
    }
    const { binding } = result;
    if (work.input.permission === 'scoped_research') {
      const spec = installed.canonicalSpec;
      if (
        !work.input.researchConsent ||
        !isGraphAgentSpec(spec) ||
        digest(spec.research) !== digest(work.input.researchConsent) ||
        spec.executionRequirements.sandbox ||
        spec.pluginBindings.length ||
        spec.workflowId ||
        binding.tools.some((tool) => !['research.fetch', 'report.html'].includes(tool.capability))
      )
        throw new AutomationAdmissionRefused('automation_research_scope_changed');
    }
    // The instruction read and authority resolution must refer to one publication.
    if (
      binding.agent?.revisionDigest !== installed.revision.revisionDigest ||
      binding.agent.revisionId !== installed.revision.id ||
      binding.agent.releaseId !== installed.release.id ||
      binding.agent.installationId !== installed.installation.id ||
      binding.agent.installationVersion !== installed.installation.version
    )
      throw new Error('Publication changed during automation preparation; retry resolution');
    if (
      work.input.modelId &&
      work.input.modelId !== 'auto' &&
      binding.model?.identifier !== work.input.modelId &&
      binding.model?.modelCatalogId !== work.input.modelId
    )
      throw new AutomationAdmissionRefused('automation_model_not_in_publication');
    return {
      schema: 'automation-native/v1',
      occurrenceDigest: occurrenceDigest(work),
      submission,
      binding
    };
  }

  private prepared(work: AutomationWork, value = work.prepared) {
    const prepared = preparationSchema.parse(value);
    const principal = prepared.binding.principal;
    if (
      prepared.occurrenceDigest !== occurrenceDigest(work) ||
      prepared.submission.idempotencyKey !== keyOf(work) ||
      prepared.submission.approvalMode !== automationApprovalMode(work.input.permission) ||
      principal.tenantId !== work.run.tenantId ||
      principal.subject.kind !== 'user' ||
      principal.subject.id !== work.run.ownerUserId ||
      principal.source !== 'automation' ||
      (work.input.resources
        ? Boolean(prepared.binding.agent) || !prepared.binding.pluginComposition?.length
        : !prepared.binding.agent)
    )
      throw new Error('Automation handoff integrity mismatch');
    return prepared;
  }

  private verifyRun(work: AutomationWork, run: RunRecord) {
    const prepared = this.prepared(work);
    const principal = prepared.binding.principal;
    if (
      run.tenantId !== principal.tenantId ||
      run.workspaceId !== principal.workspaceId ||
      (!run.input.sessionContext &&
        (run.idempotencyKey !== keyOf(work) ||
          run.idempotencyDigest !== AgentRunService.digest(prepared.submission, principal))) ||
      run.binding?.closureDigest !== prepared.binding.closureDigest ||
      !run.binding ||
      !isBindingIntact(run.binding) ||
      run.input.principal?.subject.kind !== 'user' ||
      run.input.principal.subject.id !== principal.subject.id ||
      run.input.approvalMode !== prepared.submission.approvalMode
    )
      throw new Error('Native Run does not match the frozen automation handoff');
    return prepared;
  }

  private async record(work: AutomationWork, run: RunRecord): Promise<string> {
    const prepared = this.verifyRun(work, run);
    return this.records.record(work, run, prepared.binding.agent);
  }

  async find(work: AutomationWork): Promise<string | null> {
    // No Run can legitimately exist before the prepared handoff is durable.
    if (!work.prepared) return null;
    const prepared = this.prepared(work);
    const { principal } = prepared.binding;
    const run =
      (await this.options.sessionEntry?.()?.find({ sourceId: work.run.id, ...prepared })) ??
      (await this.options.ledger.getRunByIdempotency(principal, keyOf(work)));
    if (!run) return null;
    await this.options.routeRun?.({ id: run.id, tenantId: run.tenantId });
    const id = await this.record(work, run);
    this.options.onProjected?.();
    return id;
  }

  async start(work: AutomationWork, value: Record<string, unknown>): Promise<string> {
    const prepared = this.prepared(work, value);
    const durableWork = { ...work, prepared: value };
    const existing = await this.find(durableWork);
    if (existing) return existing;
    const executor = prepared.binding.graph ? this.options.graphRuns : this.options.runs;
    if (!executor) throw new Error('Automation graph executor unavailable; leave work recoverable');
    const entry = this.options.sessionEntry?.();
    if (this.options.sessionEntry && !entry) throw new Error('session_entry_unavailable');
    const result = entry
      ? {
          outcome: 'created' as const,
          run: await entry
            .submit({
              sourceId: work.run.id,
              title: work.input.name,
              ...(work.input.projectId ? { projectId: work.input.projectId } : {}),
              ...prepared
            })
            .catch((error: unknown) => {
              if (error instanceof Error && error.message === 'project_not_accessible')
                throw new AutomationAdmissionRefused('project_not_accessible');
              throw error;
            })
        }
      : await executor.submit(prepared.submission, {
          principal: prepared.binding.principal,
          approvalMode: prepared.submission.approvalMode!,
          ...(prepared.binding.agent ? { agent: prepared.binding.agent } : {}),
          existingBinding: prepared.binding
        });
    if (result.outcome === 'refused') {
      if (result.reason === 'missing_service' || result.reason === 'unknown_capability')
        throw new Error(
          'Automation admission unavailable on this executor; leave work recoverable'
        );
      throw new AutomationAdmissionRefused(result.reason);
    }
    if (result.outcome === 'conflict') throw new Error('Automation native idempotency conflict');
    this.options.onAdmitted?.();
    // B08: after the durable ledger row exists, hand advancement to ONE
    // loop — the orchestrator's bridge when it holds this run, otherwise
    // the ledger dispatch loop that has served it all along (I-12).
    if (this.options.routeRun)
      await this.options.routeRun({ id: result.run.id, tenantId: result.run.tenantId });
    const executionId = await this.record(durableWork, result.run);
    // Close the submit-kick race: routing and the execution record have
    // committed, so this claim pass sees the run row unlocked and claimable.
    this.options.onProjected?.();
    return executionId;
  }

  async outcome(work: AutomationWork) {
    const prepared = this.prepared(work);
    const { principal } = prepared.binding;
    const run =
      (await this.options.sessionEntry?.()?.find({ sourceId: work.run.id, ...prepared })) ??
      (await this.options.ledger.getRunByIdempotency(principal, keyOf(work)));
    if (!run) throw new Error('Admitted automation Run is missing');
    this.verifyRun(work, run);
    const execution = await this.records.get(run.tenantId, work.run.id);
    if (
      !execution ||
      execution.id !== work.run.agentExecutionId ||
      execution.nativeRunId !== run.id ||
      execution.ownerUserId !== work.run.ownerUserId ||
      execution.workspaceId !== run.workspaceId
    )
      throw new Error('Automation execution identity mismatch');
    const entry = this.options.sessionEntry?.();
    if (run.input.sessionContext && entry) {
      const requiredOperations = work.input.resources
        ? prepared.binding.pluginComposition?.flatMap((plugin) =>
            plugin.selection.operations?.length ? [plugin.selection.operations] : []
          )
        : undefined;
      return entry.outcome(run, requiredOperations);
    }
    if (run.status === 'succeeded') return { status: 'succeeded' as const };
    if (run.status === 'failed' || run.status === 'canceled')
      return { status: 'failed' as const, reason: run.failure?.code ?? 'execution_canceled' };
    return { status: 'running' as const };
  }

  /**
   * B08 (pause/delete propagation): cancel the admitted native Run of one
   * in-flight occurrence through the execution authority — never a fake
   * local flag. No expectedVersion is passed, so an accepted stop intent is
   * idempotent and the ledger converges the run to canceled even if this
   * process dies right after. 'missing' = no native Run to cancel; 'terminal'
   * = it finished on its own (leave the occurrence to convergence).
   */
  async cancel(run: AutomationRun): Promise<'canceling' | 'canceled' | 'missing' | 'terminal'> {
    const execution = await this.records.get(run.tenantId, run.id);
    if (
      !execution ||
      execution.id !== run.agentExecutionId ||
      execution.ownerUserId !== run.ownerUserId
    )
      return 'missing';
    const nativeRunId = execution.nativeRunId;
    const native = await this.options.ledger.getRun(nativeRunId);
    if (
      !native ||
      native.tenantId !== run.tenantId ||
      native.workspaceId !== execution.workspaceId ||
      native.input.principal?.subject.kind !== 'user' ||
      native.input.principal.subject.id !== run.ownerUserId
    )
      return 'missing';
    if (native?.input.sessionContext && this.options.sessionEntry?.())
      return this.options.sessionEntry()!.cancel(native, `automation-stop:${run.id}`);
    const executor = native?.binding?.graph ? this.options.graphRuns : this.options.runs;
    if (!executor) throw new Error('Automation graph executor unavailable');
    const result = await executor.cancel(nativeRunId);
    if (result.outcome === 'rejected') {
      // run-missing → nothing to cancel; terminal → already finished. A
      // version conflict cannot occur without expectedVersion; if one ever
      // does, leave the occurrence to convergence instead of settling it.
      return result.reason === 'run-missing' ? 'missing' : 'terminal';
    }
    return result.outcome;
  }
}

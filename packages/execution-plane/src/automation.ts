import type { Pool } from 'pg';
import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import { runSubmitSchema, type ToolApprovalMode } from '@keeco/contracts';
import { AgentPlatformError, type AgentLifecycleService } from '@keeco/agent-platform';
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
  digest,
  type AutomationExecutionPort,
  type AutomationWork,
  type TaskDefinition
} from '@keeco/automation';

export const automationApprovalMode = (
  permission: TaskDefinition['permission']
): ToolApprovalMode =>
  ({ request_approval: 'always_ask', auto_approve: 'on_demand', full_access: 'full_access' })[
    permission
  ] as ToolApprovalMode;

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
const occurrenceDigest = (work: AutomationWork) =>
  digest({
    id: work.run.id,
    tenantId: work.run.tenantId,
    ownerUserId: work.run.ownerUserId,
    taskId: work.run.taskId,
    scheduledAt: work.run.scheduledAt,
    input: work.input
  });
/** Durable occurrence → native Run → legacy execution identity. No process owns this handoff. */
export class NativeAutomationExecution implements AutomationExecutionPort {
  constructor(
    private readonly options: {
      pool: Pool;
      ledger: RunStore;
      runs: AgentRunService;
      resolver: SubmissionResolver;
      lifecycle: AgentLifecycleService;
      workspaceId: string;
      onAdmitted?: () => void;
    }
  ) {}

  async prepare(work: AutomationWork): Promise<Record<string, unknown>> {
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
        agentId: work.input.agentId
      });
    } catch (error) {
      if (error instanceof AgentPlatformError) throw new AutomationAdmissionRefused(error.code);
      throw error;
    }
    const system = installed.canonicalSpec.instructions.system.trim();
    const parsed = runSubmitSchema.safeParse({
      idempotencyKey: keyOf(work),
      prompt: system ? `${system}\n\n${work.input.prompt}` : work.input.prompt,
      approvalMode: automationApprovalMode(work.input.permission)
    });
    if (!parsed.success) throw new AutomationAdmissionRefused('automation_submission_invalid');
    const submission = parsed.data;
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
      !prepared.binding.agent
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
      run.idempotencyKey !== keyOf(work) ||
      run.idempotencyDigest !== AgentRunService.digest(prepared.submission, principal) ||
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
    const agent = prepared.binding.agent!;
    const id = newEntityId();
    await this.options.pool.query(
      `INSERT INTO agent_executions
       (id,tenant_id,agent_id,runtime_revision_id,runtime_revision_digest,agent_plan_digest,
        trigger_id,trigger_kind,created_by,native_run_id,automation_run_id,workspace_id,
        created_at,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'schedule',$8,$9,$10,$11,$12,$12)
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
        run.createdAt
      ]
    );
    const found = await this.options.pool.query<{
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

  async find(work: AutomationWork): Promise<string | null> {
    // No Run can legitimately exist before the prepared handoff is durable.
    if (!work.prepared) return null;
    const { principal } = this.prepared(work).binding;
    const run = await this.options.ledger.getRunByIdempotency(principal, keyOf(work));
    return run ? this.record(work, run) : null;
  }

  async start(work: AutomationWork, value: Record<string, unknown>): Promise<string> {
    const prepared = this.prepared(work, value);
    const durableWork = { ...work, prepared: value };
    const existing = await this.find(durableWork);
    if (existing) return existing;
    const result = await this.options.runs.submit(prepared.submission, {
      principal: prepared.binding.principal,
      approvalMode: prepared.submission.approvalMode!,
      agent: prepared.binding.agent!,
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
    return this.record(durableWork, result.run);
  }

  async outcome(work: AutomationWork) {
    const { principal } = this.prepared(work).binding;
    const run = await this.options.ledger.getRunByIdempotency(principal, keyOf(work));
    if (!run) throw new Error('Admitted automation Run is missing');
    this.verifyRun(work, run);
    const execution = await this.options.pool.query<{ id: string; native_run_id: string }>(
      'SELECT id,native_run_id FROM agent_executions WHERE automation_run_id=$1 AND tenant_id=$2',
      [work.run.id, run.tenantId]
    );
    if (
      execution.rowCount !== 1 ||
      execution.rows[0]?.id !== work.run.agentExecutionId ||
      execution.rows[0]?.native_run_id !== run.id
    )
      throw new Error('Automation execution identity mismatch');
    if (run.status === 'succeeded') return { status: 'succeeded' as const };
    if (run.status === 'failed' || run.status === 'canceled')
      return { status: 'failed' as const, reason: run.failure?.code ?? 'execution_canceled' };
    return { status: 'running' as const };
  }
}

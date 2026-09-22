import type { Pool } from 'pg';
import {
  CollaborationResourceError,
  isTerminalOuter,
  resourceId,
  resourceText,
  type CollaborationReadActor,
  type CollaborationResourceProjection,
  type CollaborationResourceService,
  type OuterRunPrincipal,
  type OuterStatus,
  type ResourceIngestion
} from '@keeco/collaboration';
import { isBindingIntact, toolUserArguments, type ExecutionBinding } from '@keeco/agent-runtime';
import { FORMATS, isOfficeFormat } from '@keeco/office';
import { nativeRuns } from './collaboration-native-links.js';
import { isOfficeOperation, OFFICE_PLUGIN_KEY } from './office.js';

interface Outer {
  id: string;
  tenant_id: string;
  collaboration_id: string;
  workspace_id: string;
  principal: OuterRunPrincipal | null;
  status: OuterStatus;
  version: string;
}
interface Native {
  id: string;
  status: string;
  binding: ExecutionBinding | null;
}
interface Call {
  id: string;
  run_id: string;
  capability_id: string;
  capability_version: string;
  input: Record<string, unknown>;
  result: unknown;
}
function unavailable(): never {
  throw new Error('resource_projection_authority_unavailable');
}
function denied(): never {
  throw new CollaborationResourceError('collaboration_access_denied');
}
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Folds durable first-party receipts. Never executes a model/tool or trusts assistant prose. */
export class PgCollaborationResourceProjection implements CollaborationResourceProjection {
  constructor(
    private readonly pool: Pool,
    private readonly resources: CollaborationResourceService,
    private readonly authorizeActor: (actor: CollaborationReadActor) => Promise<boolean>
  ) {}

  private async outer(id: string): Promise<Outer | null> {
    return (
      (
        await this.pool.query<Outer>(
          'SELECT id,tenant_id,collaboration_id,workspace_id,principal,status,version FROM collaboration_runs WHERE id=$1',
          [id]
        )
      ).rows[0] ?? null
    );
  }

  async reconcile(
    actor: CollaborationReadActor,
    collaborationId: string,
    runIds: string[]
  ): Promise<void> {
    actor = { ...actor };
    runIds = [...runIds];
    if (
      !resourceId(collaborationId) ||
      runIds.length < 1 ||
      runIds.length > 16 ||
      runIds.some((id) => !resourceId(id))
    )
      throw new CollaborationResourceError('resource_invalid');
    if (!(await this.authorizeActor(actor))) denied();
    await this.resources.list(actor, { collaborationId, kind: '', query: '', offset: 0, limit: 1 });
    // Validate the entire requested set before making any catalog changes.
    const runs: Outer[] = [];
    for (const id of new Set(runIds)) {
      const run = await this.outer(id);
      if (
        !run ||
        run.tenant_id !== actor.tenantId ||
        run.collaboration_id !== collaborationId ||
        run.principal?.subjectKind !== 'user' ||
        run.principal.subjectId !== actor.userId
      )
        denied();
      runs.push(run);
    }
    for (const run of runs) if (isTerminalOuter(run.status)) await this.project(run, actor);
  }

  async refresh(runId: string): Promise<void> {
    const run = await this.outer(runId);
    if (!run || !isTerminalOuter(run.status) || run.principal?.subjectKind !== 'user') return;
    if (
      !(
        await this.pool.query(
          'SELECT 1 FROM collaboration_resource_projection_jobs WHERE run_id=$1 AND run_version=$2 AND available_at<=now()',
          [run.id, run.version]
        )
      ).rowCount
    )
      return;
    const actor = { tenantId: run.tenant_id, userId: run.principal.subjectId };
    try {
      if (!(await this.authorizeActor(actor))) denied();
      await this.resources.list(actor, {
        collaborationId: run.collaboration_id,
        kind: '',
        query: '',
        offset: 0,
        limit: 1
      });
      await this.project(run, actor);
    } catch (error) {
      await this.pool.query(
        `UPDATE collaboration_resource_projection_jobs SET failures=failures+1,available_at=now()+interval '5 seconds',last_error='resource_projection_unavailable' WHERE run_id=$1 AND run_version=$2`,
        [run.id, run.version]
      );
      throw error;
    }
  }

  async drain(limit: number): Promise<void> {
    const jobs = await this.pool.query<{ run_id: string }>(
      `SELECT j.run_id FROM collaboration_resource_projection_jobs j JOIN collaboration_runs r ON r.id=j.run_id AND r.tenant_id=j.tenant_id
       WHERE j.available_at<=now() AND r.status IN ('succeeded','partial','failed','cancelled') ORDER BY j.available_at,j.run_id LIMIT $1`,
      [Math.max(1, Math.min(64, Math.trunc(limit)))]
    );
    for (const job of jobs.rows) {
      try {
        await this.refresh(job.run_id);
      } catch {
        /* Durable failure/backoff stays queued; one failure cannot starve other jobs. */
      }
    }
  }

  private async project(run: Outer, actor: CollaborationReadActor): Promise<void> {
    const args = [run.collaboration_id, run.tenant_id, run.id];
    // A dangling or cross-scope native reference is not proof of an empty result.
    const invalid = await this.pool.query(
      `WITH ${nativeRuns} SELECT 1 FROM links l LEFT JOIN native_runs n ON n.outer_id=l.outer_id AND n.native_id=l.native_id WHERE l.native_id IS NOT NULL AND n.native_id IS NULL LIMIT 1`,
      args
    );
    if (invalid.rowCount) unavailable();
    const natives = (
      await this.pool.query<Native>(
        `WITH ${nativeRuns} SELECT a.id,a.status,a.binding FROM native_runs n JOIN agent_runs a ON a.id=n.native_id`,
        args
      )
    ).rows;
    if (
      !natives.length ||
      natives.some((native) => !['succeeded', 'failed', 'canceled'].includes(native.status))
    )
      unavailable();
    const calls = (
      await this.pool.query<Call>(
        `SELECT id,run_id,capability_id,capability_version,input,result FROM agent_calls WHERE run_id=ANY($1::text[]) AND kind='tool' AND status='succeeded' ORDER BY created_at,id`,
        [natives.map((native) => native.id)]
      )
    ).rows;
    const bindings = new Map(natives.map((native) => [native.id, native.binding]));
    const sources: ResourceIngestion[] = [];
    for (const call of calls) {
      if (call.capability_id !== `plugin.${OFFICE_PLUGIN_KEY}`) continue;
      const binding = bindings.get(call.run_id);
      if (
        !binding ||
        !isBindingIntact(binding) ||
        binding.principal.tenantId !== actor.tenantId ||
        binding.principal.workspaceId !== run.workspace_id ||
        binding.principal.subject.kind !== 'user' ||
        binding.principal.subject.id !== actor.userId
      )
        unavailable();
      const tool = binding.tools.find((tool) => tool.capability === call.capability_id);
      const operation = toolUserArguments(call.input)['operation'];
      if (
        !tool ||
        tool.capabilityVersion !== call.capability_version ||
        tool.plugin?.packageKey !== OFFICE_PLUGIN_KEY ||
        !tool.plugin.installationId ||
        typeof operation !== 'string' ||
        !isOfficeOperation(operation) ||
        !tool.operations.includes(operation)
      )
        unavailable();
      const result = call.result;
      if (operation === 'capabilities') continue;
      if (
        !object(result) ||
        !resourceId(result['documentId']) ||
        typeof result['version'] !== 'number' ||
        !Number.isSafeInteger(result['version']) ||
        result['version'] < 1 ||
        typeof result['digest'] !== 'string'
      )
        unavailable();
      const digest = `sha256:${result['digest'].replace(/^sha256:/, '')}`;
      if (!/^sha256:[a-f0-9]{64}$/.test(digest)) unavailable();
      const format = result['format'];
      if (typeof format !== 'string' || !isOfficeFormat(format)) unavailable();
      const suppliedName =
        typeof result['name'] === 'string' && result['name']
          ? result['name']
          : result['sourceName'];
      const name =
        typeof suppliedName === 'string' && suppliedName
          ? suppliedName
          : `未命名文档${FORMATS[format].extension}`;
      if (!resourceText(name, 255)) unavailable();
      sources.push({
        collaborationId: run.collaboration_id,
        runId: run.id,
        activityId: `call:${call.id}`,
        kind: 'artifact',
        type:
          format === 'pptx'
            ? 'presentation'
            : format === 'xlsx'
              ? 'spreadsheet'
              : format === 'code'
                ? 'code'
                : 'document',
        source: {
          kind: 'document',
          id: result['documentId'],
          version: result['version'],
          digest,
          name
        }
      });
      // Export/render attachments represent the same verified Document; do not duplicate them.
    }
    // Increasing source versions make replay deterministic even if call completion order differs.
    sources.sort(
      (a, b) =>
        a.source.id.localeCompare(b.source.id) ||
        a.source.version - b.source.version ||
        a.activityId.localeCompare(b.activityId)
    );
    for (const source of sources) {
      if (!(await this.authorizeActor(actor))) denied();
      try {
        await this.resources.ingest(actor, source);
      } catch (error) {
        // An independently deleted or invalid source is skipped. Infrastructure/ownership/CAS errors stay visible.
        if (!(error instanceof CollaborationResourceError) || error.code !== 'resource_invalid')
          throw error;
      }
    }
    await this.pool.query(
      'DELETE FROM collaboration_resource_projection_jobs WHERE run_id=$1 AND run_version=$2',
      [run.id, run.version]
    );
  }
}

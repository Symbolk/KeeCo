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
  type ResourceIngestion,
  type SessionResourceMirror
} from './collaboration-legacy-vocabulary.js';
import { isBindingIntact, toolUserArguments, type ExecutionBinding } from '@keeco/agent-runtime';
import { FORMATS, isOfficeFormat } from '@keeco/office';
import { nativeRuns } from './collaboration-native-links.js';
import { COLLABORATION_OFFICE_CAPABILITY } from '../../../packages/execution-plane/src/collaboration-office.js';
import { isOfficeOperation, OFFICE_PLUGIN_KEY } from '../../../packages/execution-plane/src/office.js';
import type { PgCollaborationResources } from './collaboration-resources.js';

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
    private readonly authorizeActor: (actor: CollaborationReadActor) => Promise<boolean>,
    private readonly documentResources: PgCollaborationResources | null = null,
    /** US09: mirrors the exact base version each verified call was
     * CAS-checked against as a session execution_read link. Unwired or
     * unbound collaborations are skipped by the adapter. */
    private readonly sessionLinks: SessionResourceMirror | null = null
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
    if (!run || !isTerminalOuter(run.status)) return;
    if (run.principal?.subjectKind !== 'user') {
      // B08/G5: a terminal run without a user principal can never be attributed
      // to a first-party reader. Jobs are enqueued for user principals, so a
      // due job here means the principal changed after enqueue — retire it
      // with an explicit durable reason instead of silently re-selecting it
      // forever (the enqueue trigger self-heals the row if a later user
      // principal version re-enqueues it).
      await this.pool.query(
        `UPDATE collaboration_resource_projection_jobs SET last_error='resource_projection_principal_not_user',available_at=now()+interval '1 day' WHERE run_id=$1 AND available_at<=now()`,
        [run.id]
      );
      return;
    }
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
    await this.drainDocumentRevisions(limit);
  }

  /** Bounded read repair for deployments still awaiting the forward-only outbox migration. */
  async reconcileDocuments(actor: CollaborationReadActor, collaborationId: string): Promise<void> {
    if (!this.documentResources || !resourceId(collaborationId))
      throw new CollaborationResourceError('resource_invalid');
    if (!(await this.authorizeActor(actor))) denied();
    await this.resources.list(actor, {
      collaborationId,
      kind: '',
      query: '',
      offset: 0,
      limit: 1
    });
    const stale = await this.pool.query<{
      owner_user_id: string;
      document_id: string;
      version: string;
    }>(
      `SELECT r.snapshot->>'sourceOwnerId' AS owner_user_id,
              r.source_id AS document_id,d.version
       FROM collaboration_resources r
       JOIN LATERAL (
         SELECT version FROM document_revisions d
         WHERE d.tenant_id=r.tenant_id
           AND d.owner_user_id=r.snapshot->>'sourceOwnerId'
           AND d.document_id=r.source_id
         ORDER BY version DESC LIMIT 1
       ) d ON true
       WHERE r.tenant_id=$1 AND r.collaboration_id=$2 AND r.source_kind='document'
         AND r.snapshot->>'status'<>'archived'
         AND (r.snapshot->'source'->>'version')::bigint<d.version
       ORDER BY r.updated_at,r.id LIMIT 100`,
      [actor.tenantId, collaborationId]
    );
    for (const row of stale.rows) {
      await this.documentResources.advanceDocumentRevision({
        tenantId: actor.tenantId,
        ownerUserId: row.owner_user_id,
        documentId: row.document_id,
        version: Number(row.version)
      });
    }
  }

  private async drainDocumentRevisions(limit: number): Promise<void> {
    if (!this.documentResources) return;
    const present = await this.pool.query<{ exists: string | null }>(
      "SELECT to_regclass('document_resource_projection_jobs')::text AS exists"
    );
    if (!present.rows[0]?.exists) return;
    const jobs = await this.pool.query<{
      tenant_id: string;
      owner_user_id: string;
      document_id: string;
      version: string;
    }>(
      `SELECT tenant_id,owner_user_id,document_id,version
       FROM document_resource_projection_jobs
       WHERE available_at<=now()
       ORDER BY available_at,tenant_id,owner_user_id,document_id,version
       LIMIT $1`,
      [Math.max(1, Math.min(64, Math.trunc(limit)))]
    );
    for (const job of jobs.rows) {
      const key = [job.tenant_id, job.owner_user_id, job.document_id, job.version];
      try {
        const complete = await this.documentResources.advanceDocumentRevision({
          tenantId: job.tenant_id,
          ownerUserId: job.owner_user_id,
          documentId: job.document_id,
          version: Number(job.version)
        });
        if (complete) {
          await this.pool.query(
            `DELETE FROM document_resource_projection_jobs
             WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 AND version=$4`,
            key
          );
        }
      } catch {
        await this.pool.query(
          `UPDATE document_resource_projection_jobs
           SET failures=failures+1,available_at=now()+interval '5 seconds',last_error='document_resource_projection_unavailable'
           WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 AND version=$4`,
          key
        );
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
      const nativeOffice = call.capability_id === COLLABORATION_OFFICE_CAPABILITY;
      if (!nativeOffice && call.capability_id !== `plugin.${OFFICE_PLUGIN_KEY}`) continue;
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
      const arguments_ = toolUserArguments(call.input);
      const operation = arguments_['operation'];
      if (
        !tool ||
        tool.capabilityVersion !== call.capability_version ||
        (nativeOffice
          ? tool.plugin !== null || tool.operations.length !== 0
          : tool.plugin?.packageKey !== OFFICE_PLUGIN_KEY || !tool.plugin.installationId) ||
        typeof operation !== 'string' ||
        !isOfficeOperation(operation) ||
        (!nativeOffice && !tool.operations.includes(operation))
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
      if (this.sessionLinks) {
        // US09 execution_read: the base (documentId, baseVersion, baseDigest)
        // the call's CAS was checked against IS the exact version this step
        // actually read. Durable and idempotent (session link dedup); a
        // mirror failure keeps the job queued so the next drain retries.
        const baseDocumentId = arguments_['documentId'];
        const baseVersion = arguments_['baseVersion'];
        const baseDigest = arguments_['baseDigest'];
        if (
          typeof baseDocumentId === 'string' &&
          resourceId(baseDocumentId) &&
          typeof baseVersion === 'number' &&
          Number.isSafeInteger(baseVersion) &&
          baseVersion >= 1 &&
          typeof baseDigest === 'string' &&
          /^sha256:[a-f0-9]{64}$/.test(baseDigest)
        ) {
          await this.sessionLinks.mirrorResource({
            collaborationId: run.collaboration_id,
            actorType: 'service',
            actorId: `run:${run.id}`,
            relation: 'execution_read',
            resourceId: `document:${baseDocumentId}`,
            versionRef: `v${baseVersion}`,
            digest: baseDigest,
            sourceRef: `call:${call.id}`
          });
        }
      }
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
    // A human edit may commit after an Office call but before this run reaches
    // terminal projection. Synchronize the latest revision even if its outbox
    // job ran earlier, before this resource was linked to the collaboration.
    if (this.documentResources) {
      for (const documentId of new Set(sources.map((source) => source.source.id))) {
        const latest = (
          await this.pool.query<{ version: string }>(
            `SELECT version FROM document_revisions
             WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3
             ORDER BY version DESC LIMIT 1`,
            [actor.tenantId, actor.userId, documentId]
          )
        ).rows[0];
        if (latest)
          await this.documentResources.advanceDocumentRevision({
            tenantId: actor.tenantId,
            ownerUserId: actor.userId,
            documentId,
            version: Number(latest.version)
          });
      }
    }
    await this.pool.query(
      'DELETE FROM collaboration_resource_projection_jobs WHERE run_id=$1 AND run_version=$2',
      [run.id, run.version]
    );
  }
}

import { SqliteRunLedgerPort } from '@keeco/plugin-platform/portable';
import { z } from 'zod';
import type { SqliteDriverPort as SqliteDatabase } from '@keeco/storage/driver';
import type { BuiltinToolContribution } from '../types.js';
import { sessionDocumentReferenceSchema } from '@keeco/contracts';
import { createOfficeUseTarget, type authorizeOfficeUse } from './session-tool.js';
import { documentReviewScope } from './document-reference.js';
import { reviewScopeValid } from '@keeco/office/portable';
import { OFFICE_USE_CAPABILITY } from '@keeco/office/task-policy';
import { officeOperationActivities } from './session-activity.js';
import type { ApplicationInvocation, NativeToolDispatchReference } from '@keeco/contracts';

export function createSqliteOfficeUseAuthorizer(
  db: SqliteDatabase
): (input: Parameters<typeof authorizeOfficeUse>[1]) => ReturnType<typeof authorizeOfficeUse> {
  return async (invocation) => {
    const p = invocation.principal;
    const row = (
      await db.query(
        `WITH RECURSIVE lineage AS (
      SELECT id,parent_run_id,tenant_id,session_id,0 AS depth FROM agent_runs WHERE id=? AND tenant_id=?
      UNION ALL SELECT p.id,p.parent_run_id,p.tenant_id,p.session_id,l.depth+1
      FROM agent_runs p JOIN lineage l ON p.id=l.parent_run_id WHERE p.tenant_id=? AND l.depth<32
    ) SELECT (SELECT json_extract(i.authority_ceiling,'$.documentReferences')
      FROM lineage l JOIN session_inputs i ON i.tenant_id=l.tenant_id AND i.session_id=l.session_id
       AND json_extract(i.claim,'$.claimedByRun')=l.id
      WHERE json_array_length(json_extract(i.authority_ceiling,'$.documentReferences'))>0 ORDER BY l.depth LIMIT 1) AS refs
      FROM agent_runs n JOIN session_memberships m ON m.session_id=n.session_id AND m.tenant_id=n.tenant_id
       AND m.principal_type='human' AND m.principal_id=? AND m.status='active'
      WHERE n.id=? AND n.tenant_id=? AND n.workspace_id=? AND n.session_id IS NOT NULL
       AND json_extract(n.binding,'$.principal.subject.kind')='user'
       AND json_extract(n.binding,'$.principal.subject.id')=?`,
        [
          invocation.runId,
          p.tenantId,
          p.tenantId,
          p.subjectId,
          invocation.runId,
          p.tenantId,
          p.workspaceId,
          p.subjectId
        ]
      )
    ).rows[0];
    if (!row) return null;
    if (row.refs === null) return [];
    const refs: unknown = JSON.parse(String(row.refs));
    if (!Array.isArray(refs) || refs.length > 16) throw new Error('office_review_scope_invalid');
    return refs.map((ref) => {
      const value = sessionDocumentReferenceSchema.parse(ref);
      const scope = documentReviewScope(value.selection, value.annotations);
      if (!reviewScopeValid(scope)) throw new Error('office_review_scope_invalid');
      return { ...scope, intent: value.intent ?? 'suggest' };
    });
  };
}

/** SQLite reads the same sealed input and live Session membership as PG. */
export function createSqliteOfficeUseTool(
  db: SqliteDatabase,
  invoke: Parameters<typeof createOfficeUseTarget>[0]['invoke'],
  applicationAuthorize?: (
    run: Parameters<BuiltinToolContribution['run']>[1],
    capability: string,
    args: Record<string, unknown>,
    native: NativeToolDispatchReference | undefined
  ) => Promise<Extract<ApplicationInvocation, { kind: 'agent' }>>
): BuiltinToolContribution {
  const committedEdits = (runId: string) => new SqliteRunLedgerPort(db).loadCorrelations(runId);
  const target = createOfficeUseTarget({
    invoke,
    committedEdits,
    authorize: createSqliteOfficeUseAuthorizer(db)
  });
  const capability = target.describeCapability!(OFFICE_USE_CAPABILITY)!;
  // Preserve the shared target's operation and argument contract. A generic
  // record hides formats, required fields and examples from native model calls.
  const schema = z.fromJSONSchema(capability.inputSchema!);
  if (!(schema instanceof z.ZodObject)) throw new Error('office_input_schema_invalid');
  return {
    operationActivities: officeOperationActivities,
    id: capability.id,
    sessionDocumentReferences: true,
    description: capability.description!,
    ...(capability.executionTimeoutMs !== undefined
      ? { executionTimeoutMs: capability.executionTimeoutMs }
      : {}),
    schema,
    sideEffect: 'idempotent',
    async run(input, run, signal, dispatch) {
      const p = run.binding?.principal;
      const tool = run.binding?.tools.find((t) => t.capability === OFFICE_USE_CAPABILITY);
      if (!p || p.subject.kind !== 'user' || !tool || !dispatch)
        throw new Error('office_invocation_unsealed');
      // NativeAgentTools has already checked this durable run/binding and live
      // membership. Adapt those trusted facts to the shared Office target.
      const application = await applicationAuthorize?.(
        run,
        OFFICE_USE_CAPABILITY,
        input,
        dispatch.native
      );
      const actualTarget = application
        ? createOfficeUseTarget({
            committedEdits,
            authorize: createSqliteOfficeUseAuthorizer(db),
            invoke: (context, operation, body, key, report) =>
              invoke(
                { ...context, application, applicationArguments: input },
                operation,
                body,
                key,
                report
              )
          })
        : target;
      const result = await actualTarget.execute(
        {
          callId: dispatch.callId,
          attemptId: run.id,
          leaseGeneration: run.leaseGeneration,
          capabilityId: OFFICE_USE_CAPABILITY,
          capabilityVersion: '1.0.0',
          input: {
            ...input,
            invocation: {
              runId: run.id,
              callId: dispatch.callId,
              attemptId: run.id,
              generation: run.leaseGeneration,
              principal: {
                tenantId: p.tenantId,
                workspaceId: run.workspaceId,
                subjectId: p.subject.id,
                subjectKind: p.subject.kind
              },
              tool
            }
          },
          idempotencyKey: `office:${run.id}:${dispatch.callId}`,
          deadlineMs: 30000,
          authorization: {
            tenantId: p.tenantId,
            workspaceId: run.workspaceId,
            subject: p.subject.id,
            grants: []
          },
          target: { id: target.id, kind: target.kind }
        },
        signal ? { signal } : undefined
      );
      if (result.outcome !== 'succeeded')
        throw new Error(result.error?.message ?? 'office_call_failed');
      return result.output as Record<string, unknown>;
    }
  };
}

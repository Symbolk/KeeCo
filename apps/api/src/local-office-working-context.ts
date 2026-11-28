import { isDeepStrictEqual } from 'node:util';
import type { RunStore } from '@keeco/agent-runtime';
import type { DocumentConsumerGuard } from '@keeco/document';
import type { SqliteDatabase, SqliteStatement } from '@keeco/storage';
import {
  officeWorkingResourceContributor,
  sessionOfficeWorkingResourceSource,
  type OfficeWorkingResources,
  type OfficeWorkingResourceSource,
  type SessionEvidenceReader
} from '@keeco/execution-plane';
import { createSqliteOfficeUseAuthorizer } from '@keeco/plugins/documents';

/** Bounded metadata from the existing execution ledgers; no document bodies. */
export function localOfficeWorkingResourceSource(
  db: SqliteDatabase,
  documentAccess: DocumentConsumerGuard
): OfficeWorkingResourceSource {
  const authorize = createSqliteOfficeUseAuthorizer(db);
  return {
    async read(run, signal) {
      signal?.throwIfAborted();
      const expected = structuredClone(run);
      const principal = expected.input.principal;
      if (principal?.subject.kind !== 'user' || !run.input.sessionContext) return null;
      if (!isDeepStrictEqual(principal, run.binding?.principal))
        throw new Error('office_working_context_access_denied');
      const bound = await db.query(
        `SELECT 1 FROM agent_runs r WHERE r.id=? AND r.tenant_id=? AND r.workspace_id=?
          AND EXISTS (SELECT 1 FROM json_each(r.binding,'$.tools') t
            WHERE json_extract(t.value,'$.capability')='office.use')`,
        [run.id, run.tenantId, run.workspaceId]
      );
      if (!bound.rows.length) return null;
      const invocation = {
        runId: run.id,
        principal: {
          tenantId: run.tenantId,
          workspaceId: run.workspaceId,
          subjectId: principal.subject.id,
          subjectKind: 'user' as const
        }
      };
      const scopes = await authorize(invocation);
      if (!scopes) throw new Error('office_working_context_access_denied');
      if (scopes.length) return null;
      const validate = async () => {
        signal?.throwIfAborted();
        if (
          !isDeepStrictEqual(run, expected) ||
          !isDeepStrictEqual(await authorize(invocation), scopes)
        )
          throw new Error('office_working_context_access_denied');
        signal?.throwIfAborted();
      };
      // JSON tree equality preserves object semantics without depending on key
      // insertion order. The predicate remains enrolled through final disclosure.
      const guard: SqliteStatement = {
        sql: `SELECT 1 FROM agent_runs r WHERE r.id=? AND r.tenant_id=? AND r.workspace_id=?
          AND r.status='running' AND r.session_id=?
          AND EXISTS (SELECT 1 FROM session_memberships m WHERE m.tenant_id=r.tenant_id
            AND m.session_id=r.session_id AND m.principal_type='human' AND m.principal_id=? AND m.status='active')
          AND EXISTS (SELECT 1 FROM json_each(r.binding,'$.tools') t WHERE json_extract(t.value,'$.capability')='office.use')
          AND NOT EXISTS (SELECT fullkey,type,atom FROM json_tree(json_extract(r.binding,'$.principal'))
            EXCEPT SELECT fullkey,type,atom FROM json_tree(?))
          AND NOT EXISTS (SELECT fullkey,type,atom FROM json_tree(?)
            EXCEPT SELECT fullkey,type,atom FROM json_tree(json_extract(r.binding,'$.principal')))`,
        params: [
          run.id,
          run.tenantId,
          run.workspaceId,
          run.input.sessionContext.sessionId,
          principal.subject.id,
          JSON.stringify(principal),
          JSON.stringify(principal)
        ],
        expectRows: 1,
        repeatableRead: true
      };
      const result = await db.withReadConsumerGuard(() =>
        db.withCommitGuard([guard], async () => {
          await validate();
          const result = await db.query(
            `WITH receipts AS (
          SELECT c.id AS call_id,json_extract(c.input,'$.operation') AS operation,
            json_extract(c.input,'$.arguments.documentId') AS input_document_id,
            c.result AS value,c.updated_at AS recorded_at
          FROM agent_calls c JOIN agent_runs r ON r.id=c.run_id
          WHERE r.id=? AND (r.execution_kind IS NULL OR r.execution_kind='legacy')
            AND c.kind='tool' AND c.status='succeeded' AND c.capability_id='office.use'
          UNION ALL
          SELECT c.call_id,json_extract(c.intent,'$.arguments.operation'),
            json_extract(c.intent,'$.arguments.arguments.documentId'),
            json_extract(c.receipt,'$.result.value'),c.receipt_recorded_at
          FROM agent_call_correlations c JOIN agent_runs r ON r.id=c.run_id
          WHERE r.id=? AND r.execution_kind='harness' AND c.kind='tool' AND c.provider_or_tool='office.use'
            AND c.dispatch_state='completed' AND json_extract(c.receipt,'$.outcome')='succeeded'
            AND COALESCE(json_extract(c.receipt,'$.result.isError'),0)=0
        ), valid AS (
          SELECT call_id,operation,json_extract(value,'$.documentId') AS document_id,
            json_extract(value,'$.digest') AS digest,json_extract(value,'$.version') AS version,recorded_at
          FROM receipts WHERE operation IN ('create','inspect','transact','compose')
            AND json_type(value)='object' AND json_type(value,'$.documentId')='text'
            AND length(json_extract(value,'$.documentId'))>0
            AND json_type(value,'$.digest')='text' AND length(json_extract(value,'$.digest'))=64
            AND json_extract(value,'$.digest') NOT GLOB '*[^a-fA-F0-9]*'
            AND (operation='create' OR input_document_id=json_extract(value,'$.documentId'))
            AND json_type(value,'$.version') IN ('integer','real')
            AND json_type(value,'$.proposalId') IS NULL AND json_type(value,'$.candidate') IS NULL
            AND json_type(value,'$.reviewScopes') IS NULL AND json_type(value,'$.status') IS NULL
            AND recorded_at IS NOT NULL
        ), ranked AS (
          SELECT *,row_number() OVER (PARTITION BY document_id ORDER BY recorded_at DESC,call_id DESC) AS position
          FROM valid WHERE version>=1 AND version<=9007199254740991 AND version=CAST(version AS INTEGER)
        ) SELECT call_id,operation,document_id,version,digest,recorded_at,count(*) OVER () AS total
          FROM ranked WHERE position=1 ORDER BY recorded_at DESC,call_id DESC LIMIT 8`,
            [run.id, run.id]
          );
          const project = async (): Promise<OfficeWorkingResources> => {
            await validate();
            return {
              totalResources: Number(result.rows[0]?.total ?? 0),
              resources: result.rows.map((row) => ({
                callId: String(row.call_id),
                operation: String(
                  row.operation
                ) as OfficeWorkingResources['resources'][number]['operation'],
                documentId: String(row.document_id),
                version: Number(row.version),
                digest: String(row.digest),
                recordedAt: new Date(String(row.recorded_at)).toISOString()
              }))
            };
          };
          return result.rows.length
            ? documentAccess(
                { tenantId: run.tenantId, userId: principal.subject.id },
                'read',
                validate,
                project
              )
            : project();
        })
      );
      signal?.throwIfAborted();
      if (!isDeepStrictEqual(run, expected))
        throw new Error('office_working_context_access_denied');
      return result;
    }
  };
}

export function createLocalOfficeWorkingResourceContributor(options: {
  db: SqliteDatabase;
  runs: Parameters<typeof officeWorkingResourceContributor>[0] & Pick<RunStore, 'getHistorySource'>;
  documents: Parameters<typeof officeWorkingResourceContributor>[2];
  documentAccess: DocumentConsumerGuard;
  history: SessionEvidenceReader;
}) {
  const contributor = officeWorkingResourceContributor(
    options.runs,
    sessionOfficeWorkingResourceSource(
      localOfficeWorkingResourceSource(options.db, options.documentAccess),
      options.runs,
      options.history
    ),
    options.documents
  );
  type Request = Parameters<typeof contributor.contribute>[0];
  const snapshot = (request: Request) =>
    structuredClone({
      runId: request.runId,
      principal: request.principal,
      scope: request.scope,
      reference: request.reference,
      sessionId: request.sessionId
    });
  const consume = async <T>(request: Request, action: () => Promise<T>): Promise<T> => {
    const expected = snapshot(request);
    const signal = request.signal;
    signal?.throwIfAborted();
    const value = await options.db.withReadConsumerGuard(action);
    // The shared contributor finishes before the final SQL fence. Its checks
    // cannot cover a caller changing authority while that last await is pending.
    signal?.throwIfAborted();
    if (request.signal !== signal || !isDeepStrictEqual(snapshot(request), expected))
      throw new Error('office_working_context_request_changed');
    return value;
  };
  return {
    ...contributor,
    contribute(request: Request) {
      return consume(request, () => contributor.contribute(request));
    },
    validate(...args: Parameters<NonNullable<typeof contributor.validate>>) {
      return consume(args[0], () => contributor.validate!(...args));
    }
  };
}

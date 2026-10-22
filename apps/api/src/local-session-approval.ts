import type { SqliteDatabase } from '@keeco/storage';
import type { RunStore } from '@keeco/agent-runtime';
import { DocumentError, type DocumentStore } from '@keeco/document';
import {
  createSessionApprovalPolicy,
  withCapabilityApprovalPolicy,
  type CapabilityPermissions
} from '@keeco/execution-plane';
import { createSqliteSessionOfficeAuthorizer } from './local-session-office.js';

/** Approval follows the same current revision and persisted Session provenance on both stores. */
export function createSqliteSessionApprovalPolicy(
  db: SqliteDatabase,
  runs: RunStore,
  documents: DocumentStore,
  sessionOwnedTools?: () => readonly string[],
  permissions?: CapabilityPermissions
) {
  const authorize = createSqliteSessionOfficeAuthorizer(db);
  const base = createSessionApprovalPolicy({
    ...(sessionOwnedTools ? { sessionOwnedTools } : {}),
    async selectedEditAuthorized({ runId, tenantId, documentId, baseVersion, baseDigest }) {
      const run = await runs.getRun(runId);
      const principal = run?.binding?.principal;
      if (!run || run.tenantId !== tenantId || principal?.subject.kind !== 'user') return false;
      const scopes = await authorize({
        runId,
        principal: {
          tenantId,
          workspaceId: run.workspaceId,
          subjectKind: 'user',
          subjectId: principal.subject.id
        }
      });
      const matching = scopes?.filter((scope) => scope.documentId === documentId) ?? [];
      return (
        matching.length > 0 &&
        matching.every(
          (scope) =>
            scope.intent === 'edit' && scope.version === baseVersion && scope.digest === baseDigest
        )
      );
    },
    async createdInSession({ runId, tenantId, documentId }) {
      const run = await runs.getRun(runId);
      const principal = run?.binding?.principal;
      if (!run || run.tenantId !== tenantId || !run.sessionId || principal?.subject.kind !== 'user')
        return false;
      if (!documents.readCurrentMetadataMany) return false;
      const [latest] = await documents
        .readCurrentMetadataMany({ tenantId, userId: principal.subject.id }, [documentId])
        .catch((error: unknown) => {
          if (error instanceof DocumentError && error.code === 'document_not_found') return [];
          throw error;
        });
      if (!latest) return false;
      const results = await db.query(
        `SELECT c.result FROM agent_runs origin JOIN agent_calls c ON c.run_id=origin.id
        WHERE origin.tenant_id=? AND origin.session_id=? AND c.kind='tool' AND c.status='succeeded'
        AND c.capability_id IN ('session.office','collaboration.office','plugin.keeco-office') AND json_extract(c.input,'$.operation') IN ('create','transact','compose','undo')
        UNION ALL SELECT COALESCE(json_extract(c.receipt,'$.result.value'),json_extract(c.receipt,'$.result')) AS result
        FROM agent_runs origin JOIN agent_call_correlations c ON c.run_id=origin.id WHERE origin.tenant_id=? AND origin.session_id=? AND c.kind='tool' AND c.dispatch_state='completed'
        AND COALESCE(json_extract(c.intent,'$.executionPin.capability'),c.provider_or_tool) IN ('session.office','collaboration.office','plugin.keeco-office')
        AND json_extract(c.receipt,'$.outcome')='succeeded' AND COALESCE(json_extract(c.intent,'$.executionPin.operation'),json_extract(c.intent,'$.arguments.operation')) IN ('create','transact','compose','undo')`,
        [tenantId, run.sessionId, tenantId, run.sessionId]
      );
      return results.rows.some((row) => {
        if (typeof row.result !== 'string') return false;
        const r = JSON.parse(row.result) as Record<string, unknown>;
        return (
          r.documentId === documentId &&
          r.version === latest.version &&
          typeof r.digest === 'string' &&
          r.digest.replace(/^sha256:/, '') === latest.digest
        );
      });
    }
  });
  return permissions ? withCapabilityApprovalPolicy(base, runs, permissions) : base;
}

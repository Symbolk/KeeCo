import type { SqliteDatabase } from '@keeco/storage';
import type { RunStore } from '@keeco/agent-runtime';
import type { DocumentStore } from '@keeco/document';
import {
  createSessionApprovalPolicy,
  withCapabilityApprovalPolicy,
  type CapabilityPermissions
} from '@keeco/execution-plane';
import { createSqliteOfficeUseAuthorizer } from '@keeco/plugins/documents';

/** Approval follows the same current revision and persisted Session provenance on both stores. */
export function sqliteSessionOwnershipPolicy(
  db: SqliteDatabase,
  runs: RunStore,
  sessionOwnedTools?: () => readonly string[]
) {
  const authorize = createSqliteOfficeUseAuthorizer(db);
  return createSessionApprovalPolicy({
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
    }
  });
}

export function createSqliteSessionApprovalPolicy(
  db: SqliteDatabase,
  runs: RunStore,
  _documents: DocumentStore,
  sessionOwnedTools?: () => readonly string[],
  permissions?: CapabilityPermissions
) {
  const base = sqliteSessionOwnershipPolicy(db, runs, sessionOwnedTools);
  return permissions ? withCapabilityApprovalPolicy(base, runs, permissions) : base;
}

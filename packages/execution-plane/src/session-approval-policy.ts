import { PgRunStore } from '@keeco/agent-runtime';
import { CapabilityPermissions, permissionSource } from './capability-permissions.js';
import type { SystemCapabilitySource } from './system-capability-catalog.js';
import type { Pool } from 'pg';
import type { RunStore, ToolApprovalPolicy } from '@keeco/agent-runtime';
import { isMutation } from '@keeco/plugins/builtin/office';
import { isOfficeOperation } from '@keeco/plugins/builtin/office';
import { authorizeSessionOffice } from './collaboration-office.js';

/** Session bookkeeping and conversation surfaces: nothing outside the session changes. */
const SESSION_INTERNAL_TOOLS: ReadonlySet<string> = new Set([
  'agent.capabilities',
  'agent.plan',
  'agent.finish',
  'agent.result',
  'session.evidence.read',
  'session.question',
  'session.delegate',
  'session.surface.publish',
  'genui.catalog',
  'genui.publish',
  'session.prompt',
  'intent.suggest',
  'session.resource.link',
  'session.title'
]);

const OFFICE_TOOLS: readonly string[] = [
  'session.office',
  'collaboration.office',
  'plugin.keeco-office'
];

/** Proposal confirmation is the human's review step; it is never waived. */
const HUMAN_ONLY_OPERATIONS: ReadonlySet<string> = new Set(['confirm']);

/**
 * New session state: `create` makes a document, `open` brings an upload into
 * the session without touching the original. Edits to an opened upload still
 * ask — only `create` counts as AI-generated provenance.
 */
const SESSION_ENTRY_OPERATIONS: ReadonlySet<string> = new Set(['create', 'open']);

export interface SessionApprovalPolicyOptions {
  selectedEditAuthorized?(input: {
    runId: string;
    tenantId: string;
    documentId: string;
    baseVersion: unknown;
    baseDigest: unknown;
  }): Promise<boolean>;
  /** Host-owned plugin contributions for private session drafts and their
   * candidate tests. This must never include publication or external writes. */
  sessionOwnedTools?: () => readonly string[];
  /** Whether the latest persisted revision was written by this session's AI. */
  createdInSession(input: {
    runId: string;
    tenantId: string;
    documentId: string;
  }): Promise<boolean>;
}

/**
 * Approval follows what the user can lose, not how the tool is labelled:
 * documents the agent created in this session, its plan and its questions are
 * the session's own state. Edits to uploaded or external documents, the
 * network and every other effectful tool still ask under both asking modes.
 */
export function createSessionApprovalPolicy(
  options: SessionApprovalPolicyOptions
): ToolApprovalPolicy {
  return {
    async waiver({ runId, tenantId, capabilityId, arguments: args, mode }) {
      if (SESSION_INTERNAL_TOOLS.has(capabilityId)) return 'session-owned';
      if (options.sessionOwnedTools?.().includes(capabilityId)) return 'session-owned';
      if (!OFFICE_TOOLS.includes(capabilityId)) return null;
      const operation = args['operation'];
      if (typeof operation !== 'string' || !isOfficeOperation(operation)) return null;
      if (HUMAN_ONLY_OPERATIONS.has(operation)) return null;
      if (SESSION_ENTRY_OPERATIONS.has(operation) || !isMutation(operation)) return 'session-owned';
      const inner = args['arguments'];
      const documentId =
        inner !== null && typeof inner === 'object' && !Array.isArray(inner)
          ? (inner as Record<string, unknown>)['documentId']
          : undefined;
      if (typeof documentId !== 'string' || documentId === '') return null;
      if (operation === 'transact' && mode === 'on_demand' && options.selectedEditAuthorized) {
        const controls = inner as Record<string, unknown>;
        if (
          await options.selectedEditAuthorized({
            runId,
            tenantId,
            documentId,
            baseVersion: controls['baseVersion'],
            baseDigest: controls['baseDigest']
          })
        )
          return 'session-owned';
      }
      return (await options.createdInSession({ runId, tenantId, documentId }))
        ? 'session-owned'
        : null;
    }
  };
}

export function createPgSessionApprovalPolicy(
  pool: Pool,
  sessionOwnedTools?: () => readonly string[],
  catalog?: SystemCapabilitySource
): ToolApprovalPolicy {
  const base = createSessionApprovalPolicy({
    ...(sessionOwnedTools ? { sessionOwnedTools } : {}),
    async selectedEditAuthorized({ runId, tenantId, documentId, baseVersion, baseDigest }) {
      const run = await pool.query<{ workspace_id: string; subject_id: string }>(
        `SELECT workspace_id, binding->'principal'->'subject'->>'id' AS subject_id
         FROM agent_runs WHERE id=$1 AND tenant_id=$2
         AND binding->'principal'->'subject'->>'kind'='user'`,
        [runId, tenantId]
      );
      const row = run.rows[0];
      if (!row) return false;
      const scopes = await authorizeSessionOffice(pool, {
        runId,
        principal: {
          tenantId,
          workspaceId: row.workspace_id,
          subjectId: row.subject_id,
          subjectKind: 'user'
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
      const found = await pool.query(
        `WITH latest AS (
           SELECT version, content_digest FROM document_revisions
           WHERE tenant_id=$2 AND document_id=$4 ORDER BY version DESC LIMIT 1
         ), receipts AS (
           SELECT origin.session_id, c.result
           FROM agent_runs origin JOIN agent_calls c ON c.run_id=origin.id
           WHERE origin.tenant_id=$2 AND c.kind='tool' AND c.status='succeeded'
             AND c.capability_id=ANY($3::text[])
             AND c.input->>'operation' IN ('create','transact','compose','undo')
           UNION ALL
           SELECT origin.session_id,
             COALESCE(c.receipt->'result'->'value', c.receipt->'result') AS result
           FROM agent_runs origin JOIN agent_call_correlations c ON c.run_id=origin.id
           WHERE origin.tenant_id=$2 AND c.kind='tool' AND c.dispatch_state='completed'
             AND COALESCE(c.intent->'executionPin'->>'capability', c.provider_or_tool)=ANY($3::text[])
             AND c.receipt->>'outcome'='succeeded'
             AND COALESCE(c.intent->'executionPin'->>'operation', c.intent->'arguments'->>'operation')
                 IN ('create','transact','compose','undo')
         ) SELECT 1 FROM agent_runs current JOIN receipts ON receipts.session_id=current.session_id
           CROSS JOIN latest
          WHERE current.id=$1 AND current.tenant_id=$2 AND current.session_id IS NOT NULL
            AND receipts.result->>'documentId'=$4
            AND receipts.result->>'version'=latest.version::text
            AND replace(receipts.result->>'digest','sha256:','')=latest.content_digest
          LIMIT 1`,
        [runId, tenantId, OFFICE_TOOLS, documentId]
      );
      return found.rowCount !== null && found.rowCount > 0;
    }
  });
  const permissions = new CapabilityPermissions(pool, catalog);
  return withCapabilityApprovalPolicy(base, new PgRunStore(pool), permissions);
}

/** Both local and server run drivers consume the same current account grants. */
export function withCapabilityApprovalPolicy(
  base: ToolApprovalPolicy,
  store: Pick<RunStore, 'getRun'>,
  permissions: CapabilityPermissions
): ToolApprovalPolicy {
  return {
    async waiver(input) {
      const definition = permissions.definition(input.capabilityId);
      if (definition) {
        const run = await store.getRun(input.runId);
        if (!run || run.tenantId !== input.tenantId || !run.input.principal)
          return 'authorization-required';
        const offer = await permissions.offer(run, definition.id, input.arguments);
        if (!offer) return 'authorization-denied';
        if (await permissions.allows(permissionSource(run.input.principal), offer, run))
          return 'persistent-grant';
        return 'authorization-denied';
      }
      return base.waiver(input);
    }
  };
}

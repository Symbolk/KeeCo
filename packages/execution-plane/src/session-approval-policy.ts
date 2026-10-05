import type { Pool } from 'pg';
import type { ToolApprovalPolicy } from '@keeco/agent-runtime';
import { isMutation } from '@keeco/office';
import { isOfficeOperation } from './office.js';

/** Session bookkeeping and conversation surfaces: nothing outside the session changes. */
const SESSION_INTERNAL_TOOLS: ReadonlySet<string> = new Set([
  'agent.capabilities',
  'agent.plan',
  'agent.finish',
  'agent.result',
  'session.question',
  'session.delegate',
  'session.surface.publish',
  'session.resource.link'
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
  /** Whether `documentId` was produced by a succeeded create in this run's session. */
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
    async waiver({ runId, tenantId, capabilityId, arguments: args }) {
      if (SESSION_INTERNAL_TOOLS.has(capabilityId)) return 'session-owned';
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
      return (await options.createdInSession({ runId, tenantId, documentId }))
        ? 'session-owned'
        : null;
    }
  };
}

export function createPgSessionApprovalPolicy(pool: Pool): ToolApprovalPolicy {
  return createSessionApprovalPolicy({
    async createdInSession({ runId, tenantId, documentId }) {
      const found = await pool.query(
        `SELECT 1
           FROM agent_runs current
           JOIN agent_runs origin
             ON origin.session_id = current.session_id AND origin.tenant_id = current.tenant_id
           JOIN agent_calls c ON c.run_id = origin.id
          WHERE current.id = $1 AND current.tenant_id = $2 AND current.session_id IS NOT NULL
            AND c.kind = 'tool' AND c.status = 'succeeded'
            AND c.capability_id = ANY($3::text[])
            AND c.input->>'operation' = 'create'
            AND c.result->>'documentId' = $4
          LIMIT 1`,
        [runId, tenantId, OFFICE_TOOLS, documentId]
      );
      return found.rowCount !== null && found.rowCount > 0;
    }
  });
}

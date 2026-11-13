import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Pool } from 'pg';
import type { AgentContextContributor } from '@keeco/agent-context';
import type { AgentReferenceRequest, RunStore, WorkingRunIdentity } from '@keeco/agent-runtime';
import type { DocumentRevisionMetadata, DocumentStore } from '@keeco/document';
import { sessionOfficeWorkingResourceSource } from './office-history-resources.js';
import type { SessionEvidenceReader } from './session-evidence.js';
import { authorizeSessionOffice } from './collaboration-office.js';

import {
  isOfficeCommittedReceiptOperation,
  type OfficeCommittedReceiptOperation
} from './office-history-context.js';

const resourceLimit = 8;

/** Domain-owned receipt facts; never tool arguments, plans, inspections or document bodies. */
export interface OfficeWorkingResources {
  totalResources: number;
  coverage?: 'current-run-and-sealed-session-office-receipts';
  resources: {
    callId: string;
    operation: OfficeCommittedReceiptOperation;
    documentId: string;
    version: number;
    digest: string;
    recordedAt: string | null;
    /** Historical provenance is selected and verified by the Session owner. */
    source?: { runId: string; reference: string; digest: string };
  }[];
}

export interface OfficeWorkingResourceSource {
  /** null means unsupported/unbound, not an assertion that the task has no resources. */
  read(run: WorkingRunIdentity, signal?: AbortSignal): Promise<OfficeWorkingResources | null>;
}

type Runs = Pick<RunStore, 'getWorkingIdentity' | 'revalidateSessionRun'>;
type Documents = Pick<
  DocumentStore,
  'readRevisionMetadata' | 'readRevisionMetadataMany' | 'readCurrentMetadataMany'
>;

function assertOwner(
  run: WorkingRunIdentity | null,
  request: AgentReferenceRequest
): asserts run is WorkingRunIdentity {
  const principal = request.principal;
  if (
    !run ||
    run.id !== request.runId ||
    run.status !== 'running' ||
    !principal ||
    !request.scope ||
    run.tenantId !== principal.tenantId ||
    run.workspaceId !== principal.workspaceId ||
    run.tenantId !== request.scope.tenantId ||
    run.workspaceId !== request.scope.workspaceId ||
    !isDeepStrictEqual(run.input.principal, principal) ||
    !isDeepStrictEqual(run.binding?.principal, principal) ||
    request.sessionId !== run.input.sessionContext?.sessionId ||
    !isDeepStrictEqual(request.reference, run.input.context)
  )
    throw new Error('office_working_context_access_denied');
}

function validMetadata(
  metadata: DocumentRevisionMetadata | undefined,
  run: WorkingRunIdentity,
  documentId: string
): metadata is DocumentRevisionMetadata {
  return (
    !!metadata &&
    metadata.actor.tenantId === run.tenantId &&
    metadata.actor.userId === run.input.principal?.subject.id &&
    metadata.documentId === documentId &&
    Number.isSafeInteger(metadata.version) &&
    metadata.version >= 1 &&
    /^[a-f0-9]{64}$/i.test(metadata.digest) &&
    metadata.recordedAt instanceof Date &&
    Number.isFinite(metadata.recordedAt.getTime())
  );
}

/** Rebuild every time from domain owners. The Context/Harness layers own no Office state. */
export function officeWorkingResourceContributor(
  runs: Runs,
  source: OfficeWorkingResourceSource,
  documents: Documents
): AgentContextContributor {
  const read = async (request: AgentReferenceRequest) => {
    if (!request.principal || !documents.readCurrentMetadataMany) return null;
    const authorize = async () => {
      request.signal?.throwIfAborted();
      const run = await runs.getWorkingIdentity?.(request.runId);
      assertOwner(run ?? null, request);
      if (!run) throw new Error('office_working_context_access_denied');
      if (run.input.sessionContext && !(await runs.revalidateSessionRun?.(run.id))?.ok)
        throw new Error('office_working_context_access_denied');
      return run;
    };
    const run = await authorize();
    if (run.input.principal?.subject.kind !== 'user' || !run.input.sessionContext) return null;
    const facts = await source.read(run, request.signal);
    if (!facts) return null;
    if (
      !Number.isSafeInteger(facts.totalResources) ||
      facts.totalResources < facts.resources.length ||
      facts.resources.length !== Math.min(facts.totalResources, resourceLimit) ||
      new Set(facts.resources.map((item) => item.documentId)).size !== facts.resources.length ||
      facts.resources.some(
        (item) =>
          !item.callId ||
          !item.documentId ||
          (!['create', 'inspect', 'transact', 'compose'].includes(item.operation) &&
            // Historical generation, rendering and theme receipts carry the same
            // verified committed revision proof as other Office operations.
            !(item.source && isOfficeCommittedReceiptOperation(item.operation))) ||
          !Number.isSafeInteger(item.version) ||
          item.version < 1 ||
          !/^[a-f0-9]{64}$/i.test(item.digest) ||
          (item.recordedAt === null
            ? !item.source
            : !Number.isFinite(new Date(item.recordedAt).getTime())) ||
          (item.source !== undefined &&
            (!item.source.runId ||
              item.source.runId === run.id ||
              !item.source.reference ||
              !/^sha256:[a-f0-9]{64}$/.test(item.source.digest)))
      )
    )
      throw new Error('office_working_context_invalid_source');
    const actor = { tenantId: run.tenantId, userId: run.input.principal.subject.id };
    const [observed, current] = await Promise.all([
      documents.readRevisionMetadataMany
        ? documents.readRevisionMetadataMany(actor, facts.resources)
        : Promise.all(
            facts.resources.map((item) =>
              documents.readRevisionMetadata(actor, item.documentId, item.version)
            )
          ),
      documents.readCurrentMetadataMany(
        actor,
        facts.resources.map((item) => item.documentId)
      )
    ]);
    if (observed.length !== facts.resources.length || current.length !== facts.resources.length)
      throw new Error('office_working_context_invalid_source');
    const resources = facts.resources.map((item, index) => {
      const revision = observed[index],
        head = current[index];
      if (
        !validMetadata(revision, run, item.documentId) ||
        !validMetadata(head, run, item.documentId) ||
        revision.version !== item.version ||
        revision.digest !== item.digest ||
        head.version < revision.version ||
        (head.version === revision.version && head.digest !== revision.digest)
      )
        throw new Error('office_working_context_revision_mismatch');
      return {
        documentId: item.documentId,
        observed: {
          runId: item.source?.runId ?? run.id,
          ...(item.source ? { evidence: item.source } : {}),
          callId: item.callId,
          operation: item.operation,
          version: revision.version,
          digest: revision.digest,
          receiptRecordedAt: item.recordedAt
        },
        current: {
          version: head.version,
          digest: head.digest,
          committedAt: head.recordedAt.toISOString()
        },
        state: head.version === revision.version ? 'observed-current' : 'changed-since-observation'
      };
    });
    // The driver may record a model intent between assembly and adoption; all
    // authority and generation fields must remain stable, only that counter may advance.
    const freshFacts = await source.read(run, request.signal);
    const fresh = await authorize();
    if (
      !isDeepStrictEqual(facts, freshFacts) ||
      !isDeepStrictEqual({ ...run, driverVersion: fresh.driverVersion }, fresh) ||
      fresh.driverVersion < run.driverVersion
    )
      throw new Error('office_working_context_changed_during_read');
    request.signal?.throwIfAborted();
    if (!resources.length) return null;
    return JSON.stringify({
      coverage: facts.coverage ?? 'current-run-successful-unscoped-office-receipts',
      driverVersion: run.driverVersion,
      authorityDigest: createHash('sha256')
        .update(JSON.stringify({ ...run, driverVersion: 0 }))
        .digest('hex'),
      meaning:
        'Current Run observations take precedence; otherwise the last selected sealed Session observation is used. Each is checked against the current committed revision. This is not a body inspection, visual verification, proof of pending/unknown call success, or permission to overwrite. Inspect the current document before choosing edit coordinates; writes still require domain CAS and authorization.',
      totalResources: facts.totalResources,
      omittedResources: facts.totalResources - resources.length,
      resources
    });
  };
  return {
    id: 'keeco.office-working-resources',
    version: '2',
    order: -190,
    contribute: read,
    async validate(request, content) {
      const current = (await read(request)) ?? '';
      if (current === content) return;
      if (current && content) {
        const fresh = JSON.parse(current) as { driverVersion: number };
        const expected = JSON.parse(content) as { driverVersion: number };
        if (
          Number.isSafeInteger(expected.driverVersion) &&
          expected.driverVersion >= 0 &&
          expected.driverVersion <= fresh.driverVersion &&
          isDeepStrictEqual({ ...fresh, driverVersion: expected.driverVersion }, expected)
        )
          return;
      }
      throw new Error('office_working_context_changed_before_adoption');
    }
  };
}

/** Bound the SQL result before transferring it; JSON bodies never cross this port. */
export function pgOfficeWorkingResourceSource(pool: Pool): OfficeWorkingResourceSource {
  return {
    async read(run) {
      const principal = run.input.principal;
      if (principal?.subject.kind !== 'user' || !run.input.sessionContext) return null;
      const scopes = await authorizeSessionOffice(pool, {
        runId: run.id,
        principal: {
          tenantId: run.tenantId,
          workspaceId: run.workspaceId,
          subjectId: principal.subject.id,
          subjectKind: 'user'
        }
      });
      if (scopes === null) throw new Error('office_working_context_access_denied');
      // A selection grant does not authorize exposing whole-document metadata.
      if (scopes.length) return null;
      const result = await pool.query<{
        call_id: string;
        operation: OfficeWorkingResources['resources'][number]['operation'];
        document_id: string;
        version: string;
        digest: string;
        recorded_at: Date;
        total: string;
      }>(
        `WITH run AS (
          SELECT id, execution_kind FROM agent_runs WHERE id=$1 AND tenant_id=$2 AND workspace_id=$3
            AND status='running' AND binding->'principal'=$4::jsonb
            AND binding->'tools' @> '[{"capability":"session.office"}]'::jsonb
        ), receipts AS (
          SELECT c.id AS call_id, c.input->>'operation' AS operation,
            c.input->'arguments'->>'documentId' AS input_document_id, c.result AS value, c.updated_at AS recorded_at
          FROM agent_calls c JOIN run r ON r.id=c.run_id
          WHERE (r.execution_kind IS NULL OR r.execution_kind='legacy') AND c.kind='tool'
            AND c.status='succeeded' AND c.capability_id='session.office'
          UNION ALL
          SELECT c.call_id, c.intent->'arguments'->>'operation',
            c.intent->'arguments'->'arguments'->>'documentId', c.receipt->'result'->'value', c.receipt_recorded_at
          FROM agent_call_correlations c JOIN run r ON r.id=c.run_id
          WHERE r.execution_kind='harness' AND c.kind='tool' AND c.provider_or_tool='session.office'
            AND c.dispatch_state='completed' AND c.receipt->>'outcome'='succeeded'
            AND COALESCE(c.receipt->'result'->>'isError','false')='false'
        ), valid AS (
          SELECT call_id,operation,value->>'documentId' AS document_id,value->>'digest' AS digest,recorded_at,
            CASE WHEN jsonb_typeof(value->'version')='number' THEN (value->>'version')::numeric END AS version
          FROM receipts WHERE operation IN ('create','inspect','transact','compose')
            AND jsonb_typeof(value)='object' AND jsonb_typeof(value->'documentId')='string'
            AND length(value->>'documentId')>0 AND value->>'digest' ~ '^[a-fA-F0-9]{64}$'
            AND (operation='create' OR input_document_id=value->>'documentId')
            AND NOT value ?| array['proposalId','candidate','reviewScopes','status'] AND recorded_at IS NOT NULL
        ), latest AS (
          SELECT DISTINCT ON (document_id) * FROM valid
          WHERE version>=1 AND version<=9007199254740991 AND version=trunc(version)
          ORDER BY document_id,recorded_at DESC,call_id DESC
        ) SELECT *,count(*) OVER () AS total FROM latest ORDER BY recorded_at DESC,call_id DESC LIMIT $5`,
        [run.id, run.tenantId, run.workspaceId, principal, resourceLimit]
      );
      return {
        totalResources: Number(result.rows[0]?.total ?? 0),
        resources: result.rows.map((row) => ({
          callId: row.call_id,
          operation: row.operation,
          documentId: row.document_id,
          version: Number(row.version),
          digest: row.digest,
          recordedAt: new Date(row.recorded_at).toISOString()
        }))
      };
    }
  };
}

export function createPgOfficeWorkingResourceContributor(
  pool: Pool,
  runs: Runs & Pick<RunStore, 'getHistorySource'>,
  documents: Documents,
  history?: SessionEvidenceReader
): AgentContextContributor {
  const current = pgOfficeWorkingResourceSource(pool);
  return officeWorkingResourceContributor(
    runs,
    history ? sessionOfficeWorkingResourceSource(current, runs, history) : current,
    documents
  );
}

import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import {
  applyDomainMigrations,
  type SqliteDriverPort,
  type SqliteDriverStatement
} from '@keeco/storage/driver';
import {
  authorizationEvidenceSchema,
  obligationSchema,
  type OwnerScopeRef
} from '@keeco/contracts';
import type { AuthorizationAuditEntry } from './authorization-port.js';

export interface AuthorizationAuditStore {
  append(entry: AuthorizationAuditEntry): Promise<void>;
  /** Caller must authorize history access; storage additionally enforces both owner keys. */
  readDecision(scope: OwnerScopeRef, decisionId: string): Promise<AuthorizationAuditEntry | null>;
}

const payloadSchema = z.object({
  reason: z.string().nullable(),
  policyVersion: z.string().nullable(),
  expiresAt: z.string().nullable(),
  obligations: z.array(obligationSchema),
  initiatorKind: z.string().nullable(),
  initiatorId: z.string().nullable(),
  representedKind: z.string().nullable(),
  representedId: z.string().nullable(),
  delegationId: z.string().nullable(),
  callId: z.string().nullable(),
  attemptId: z.string().nullable(),
  generation: z.number().nullable(),
  operationVersion: z.string().nullable(),
  supersedesDecisionId: z.string().nullable(),
  evidence: authorizationEvidenceSchema.nullable().optional(),
  evidenceStatus: z.enum(['recorded', 'legacy-incomplete', 'missing-required']).optional()
});
const rowSchema = z.object({
  id: z.string(),
  tenant_id: z.string(),
  user_id: z.string(),
  principal_kind: z.string(),
  principal_id: z.string(),
  action: z.string(),
  resource_type: z.string(),
  resource_id: z.string().nullable(),
  effect: z.enum(['allow', 'deny', 'step_up', 'approval_required', 'unavailable']),
  occurred_at: z.union([z.string(), z.date()]),
  payload: z.unknown()
});

function readEntry(value: unknown): AuthorizationAuditEntry {
  const row = rowSchema.parse(value);
  const payload = payloadSchema.parse(
    typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload
  );
  const evidence = payload.evidence ?? null;
  if (evidence && payload.policyVersion !== evidence.policyVersion)
    throw new Error('authorization_audit_evidence_mismatch');
  return {
    decisionId: row.id,
    at: row.occurred_at instanceof Date ? row.occurred_at.toISOString() : row.occurred_at,
    action: row.action,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    scopeTenantId: row.tenant_id,
    scopeUserId: row.user_id,
    principalKind: row.principal_kind,
    principalId: row.principal_id,
    effect: row.effect,
    ...payload,
    evidence,
    evidenceStatus: evidence
      ? 'recorded'
      : payload.evidenceStatus === 'missing-required'
        ? 'missing-required'
        : 'legacy-incomplete'
  };
}
const schema = `CREATE TABLE IF NOT EXISTS authorization_decisions (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL,
  principal_kind TEXT NOT NULL, principal_id TEXT NOT NULL, action TEXT NOT NULL,
  resource_type TEXT NOT NULL, resource_id TEXT, effect TEXT NOT NULL,
  occurred_at TEXT NOT NULL, payload TEXT NOT NULL)`;
function values(entry: AuthorizationAuditEntry) {
  // Explicit projection: proof, headers, arguments and accidental extra object fields cannot enter the log.
  const payload = payloadSchema.parse({
    reason: entry.reason,
    policyVersion: entry.policyVersion,
    expiresAt: entry.expiresAt,
    obligations: entry.obligations.map((value) => obligationSchema.parse(value)),
    initiatorKind: entry.initiatorKind,
    initiatorId: entry.initiatorId,
    representedKind: entry.representedKind,
    representedId: entry.representedId,
    delegationId: entry.delegationId,
    callId: entry.callId,
    attemptId: entry.attemptId,
    generation: entry.generation,
    operationVersion: entry.operationVersion,
    supersedesDecisionId: entry.supersedesDecisionId,
    evidence: entry.evidence ?? null,
    evidenceStatus: entry.evidence
      ? 'recorded'
      : entry.evidenceStatus === 'missing-required'
        ? 'missing-required'
        : 'legacy-incomplete'
  });
  if (payload.evidence && payload.policyVersion !== payload.evidence.policyVersion)
    throw new Error('authorization_audit_evidence_mismatch');
  return [
    entry.decisionId,
    entry.scopeTenantId,
    entry.scopeUserId,
    entry.principalKind,
    entry.principalId,
    entry.action,
    entry.resourceType,
    entry.resourceId,
    entry.effect,
    entry.at,
    JSON.stringify(payload)
  ];
}
const columns =
  '(id,tenant_id,user_id,principal_kind,principal_id,action,resource_type,resource_id,effect,occurred_at,payload)';
export class SqliteAuthorizationAuditStore implements AuthorizationAuditStore {
  private constructor(private readonly db: SqliteDriverPort) {}
  static async open(db: SqliteDriverPort): Promise<SqliteAuthorizationAuditStore> {
    await applyDomainMigrations(db, 'authorization-audit', [
      {
        version: 1,
        statements: [
          { sql: schema },
          {
            sql: 'CREATE INDEX IF NOT EXISTS authorization_decisions_scope_time ON authorization_decisions(tenant_id,user_id,occurred_at)'
          }
        ]
      }
    ]);
    return new SqliteAuthorizationAuditStore(db);
  }
  async append(entry: AuthorizationAuditEntry): Promise<void> {
    const statement = this.appendStatement(entry);
    await this.db.query(statement.sql, statement.params);
  }
  /** Include in the owning domain's existing batch; does not commit business state itself. */
  appendStatement(entry: AuthorizationAuditEntry) {
    return {
      sql: `INSERT INTO authorization_decisions ${columns} VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      params: values(entry),
      expectRows: 1
    } satisfies SqliteDriverStatement;
  }
  async readDecision(
    scope: OwnerScopeRef,
    decisionId: string
  ): Promise<AuthorizationAuditEntry | null> {
    const result = await this.db.query(
      'SELECT * FROM authorization_decisions WHERE tenant_id=? AND user_id=? AND id=?',
      [scope.tenantId, scope.userId, decisionId]
    );
    return result.rows[0] ? readEntry(result.rows[0]) : null;
  }
}
export class PgAuthorizationAuditStore implements AuthorizationAuditStore {
  /** Supply the owning domain's transaction client for atomic mutation + evidence writes. */
  constructor(private readonly pool: Pick<Pool | PoolClient, 'query'>) {}
  async append(entry: AuthorizationAuditEntry): Promise<void> {
    await this.pool.query(
      `INSERT INTO authorization_decisions ${columns} VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
      values(entry)
    );
  }
  async readDecision(
    scope: OwnerScopeRef,
    decisionId: string
  ): Promise<AuthorizationAuditEntry | null> {
    const result = await this.pool.query(
      'SELECT * FROM authorization_decisions WHERE tenant_id=$1 AND user_id=$2 AND id=$3',
      [scope.tenantId, scope.userId, decisionId]
    );
    return result.rows[0] ? readEntry(result.rows[0]) : null;
  }
}

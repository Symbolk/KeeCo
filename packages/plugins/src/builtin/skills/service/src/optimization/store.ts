import type { Pool } from 'pg';
import type { AkoCandidate, AkoReport, AkoSuite, SkillUpgradeRequest } from './types.js';

export interface AkoStore {
  saveSuite(suite: AkoSuite): Promise<void>;
  getSuite(tenantId: string, id: string): Promise<AkoSuite | null>;
  saveCandidate(candidate: AkoCandidate): Promise<void>;
  getCandidate(tenantId: string, id: string): Promise<AkoCandidate | null>;
  saveReport(report: AkoReport): Promise<void>;
  getReport(tenantId: string, id: string): Promise<AkoReport | null>;
  listReports(tenantId: string, candidateId: string): Promise<AkoReport[]>;
  saveUpgrade(request: SkillUpgradeRequest): Promise<SkillUpgradeRequest>;
  getUpgrade(tenantId: string, id: string): Promise<SkillUpgradeRequest | null>;
  decideUpgrade(input: {
    tenantId: string;
    id: string;
    decidedBy: string;
    status: 'approved' | 'rejected';
    decidedAt: string;
  }): Promise<SkillUpgradeRequest | null>;
  claimUpgrade(input: {
    tenantId: string;
    id: string;
    now: string;
    leaseUntil: string;
    claimId: string;
  }): Promise<SkillUpgradeRequest | null>;
  finishUpgrade(input: {
    tenantId: string;
    id: string;
    claimId: string;
    status: 'published' | 'failed';
    revisionId?: string;
  }): Promise<SkillUpgradeRequest | null>;
}

export class InMemoryAkoStore implements AkoStore {
  private readonly suites = new Map<string, AkoSuite>();
  private readonly candidates = new Map<string, AkoCandidate>();
  private readonly reports = new Map<string, AkoReport>();
  private readonly upgrades = new Map<string, SkillUpgradeRequest>();
  private key(tenantId: string, id: string): string {
    return `${tenantId}:${id}`;
  }
  async saveSuite(suite: AkoSuite): Promise<void> {
    this.suites.set(this.key(suite.tenantId, suite.id), structuredClone(suite));
  }
  async getSuite(tenantId: string, id: string): Promise<AkoSuite | null> {
    return structuredClone(this.suites.get(this.key(tenantId, id)) ?? null);
  }
  async saveCandidate(candidate: AkoCandidate): Promise<void> {
    this.candidates.set(this.key(candidate.tenantId, candidate.id), structuredClone(candidate));
  }
  async getCandidate(tenantId: string, id: string): Promise<AkoCandidate | null> {
    return structuredClone(this.candidates.get(this.key(tenantId, id)) ?? null);
  }
  async saveReport(report: AkoReport): Promise<void> {
    this.reports.set(this.key(report.tenantId, report.id), structuredClone(report));
  }
  async getReport(tenantId: string, id: string): Promise<AkoReport | null> {
    return structuredClone(this.reports.get(this.key(tenantId, id)) ?? null);
  }
  async listReports(tenantId: string, candidateId: string): Promise<AkoReport[]> {
    return [...this.reports.values()]
      .filter((row) => row.tenantId === tenantId && row.candidateId === candidateId)
      .sort(
        (left, right) =>
          right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id)
      )
      .map((row) => structuredClone(row));
  }
  async saveUpgrade(request: SkillUpgradeRequest): Promise<SkillUpgradeRequest> {
    const key = this.key(request.tenantId, request.id);
    const existing = this.upgrades.get(key);
    if (existing) return structuredClone(existing);
    this.upgrades.set(key, structuredClone(request));
    return structuredClone(request);
  }
  async getUpgrade(tenantId: string, id: string): Promise<SkillUpgradeRequest | null> {
    return structuredClone(this.upgrades.get(this.key(tenantId, id)) ?? null);
  }
  async decideUpgrade(input: {
    tenantId: string;
    id: string;
    decidedBy: string;
    status: 'approved' | 'rejected';
    decidedAt: string;
  }): Promise<SkillUpgradeRequest | null> {
    const key = this.key(input.tenantId, input.id);
    const current = this.upgrades.get(key);
    if (!current) return null;
    if (current.status !== 'pending') return structuredClone(current);
    const next: SkillUpgradeRequest = {
      ...current,
      status: input.status,
      decidedBy: input.decidedBy,
      decidedAt: input.decidedAt
    };
    this.upgrades.set(key, next);
    return structuredClone(next);
  }
  async finishUpgrade(input: {
    tenantId: string;
    id: string;
    claimId: string;
    status: 'published' | 'failed';
    revisionId?: string;
  }): Promise<SkillUpgradeRequest | null> {
    const key = this.key(input.tenantId, input.id);
    const current = this.upgrades.get(key);
    if (!current || current.status !== 'publishing' || current.promotionClaimId !== input.claimId)
      return current ? structuredClone(current) : null;
    const next: SkillUpgradeRequest = {
      ...current,
      status: input.status,
      promotionLeaseUntil: null,
      promotionClaimId: null,
      revisionId: input.revisionId ?? null
    };
    this.upgrades.set(key, next);
    return structuredClone(next);
  }
  async claimUpgrade(input: {
    tenantId: string;
    id: string;
    now: string;
    leaseUntil: string;
    claimId: string;
  }): Promise<SkillUpgradeRequest | null> {
    const key = this.key(input.tenantId, input.id);
    const current = this.upgrades.get(key);
    if (!current) return null;
    if (
      current.status !== 'approved' &&
      !(
        current.status === 'publishing' &&
        current.promotionLeaseUntil &&
        current.promotionLeaseUntil <= input.now
      )
    )
      return structuredClone(current);
    const next: SkillUpgradeRequest = {
      ...current,
      status: 'publishing',
      promotionLeaseUntil: input.leaseUntil,
      promotionClaimId: input.claimId
    };
    this.upgrades.set(key, next);
    return structuredClone(next);
  }
}

export class PgAkoStore implements AkoStore {
  constructor(private readonly pool: Pool) {}

  private async save(table: string, tenantId: string, id: string, body: unknown): Promise<void> {
    await this.pool.query(`INSERT INTO ${table} (tenant_id, id, body) VALUES ($1, $2, $3::jsonb)`, [
      tenantId,
      id,
      JSON.stringify(body)
    ]);
  }

  private async get<T>(table: string, tenantId: string, id: string): Promise<T | null> {
    const result = await this.pool.query<{ body: T }>(
      `SELECT body FROM ${table} WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id]
    );
    return result.rows[0]?.body ?? null;
  }

  saveSuite(suite: AkoSuite): Promise<void> {
    return this.save('ako_suites', suite.tenantId, suite.id, suite);
  }
  getSuite(tenantId: string, id: string): Promise<AkoSuite | null> {
    return this.get('ako_suites', tenantId, id);
  }
  saveCandidate(candidate: AkoCandidate): Promise<void> {
    return this.save('ako_candidates', candidate.tenantId, candidate.id, candidate);
  }
  getCandidate(tenantId: string, id: string): Promise<AkoCandidate | null> {
    return this.get('ako_candidates', tenantId, id);
  }
  saveReport(report: AkoReport): Promise<void> {
    return this.pool
      .query(
        `INSERT INTO ako_reports (tenant_id, id, candidate_id, body) VALUES ($1, $2, $3, $4::jsonb)`,
        [report.tenantId, report.id, report.candidateId, JSON.stringify(report)]
      )
      .then(() => {});
  }
  getReport(tenantId: string, id: string): Promise<AkoReport | null> {
    return this.get('ako_reports', tenantId, id);
  }
  async listReports(tenantId: string, candidateId: string): Promise<AkoReport[]> {
    const result = await this.pool.query<{ body: AkoReport }>(
      `SELECT body FROM ako_reports WHERE tenant_id = $1 AND candidate_id = $2 ORDER BY created_at DESC LIMIT 100`,
      [tenantId, candidateId]
    );
    return result.rows.map((row) => row.body);
  }
  async saveUpgrade(request: SkillUpgradeRequest): Promise<SkillUpgradeRequest> {
    const result = await this.pool.query<{ body: SkillUpgradeRequest }>(
      `INSERT INTO skill_upgrade_requests (tenant_id,id,session_id,requested_by,report_id,status,promotion_lease_until,body)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
       ON CONFLICT (tenant_id,id) DO UPDATE SET id=EXCLUDED.id
       RETURNING body`,
      [
        request.tenantId,
        request.id,
        request.sessionId,
        request.requestedBy,
        request.reportId,
        request.status,
        request.promotionLeaseUntil,
        JSON.stringify(request)
      ]
    );
    return result.rows[0]!.body;
  }
  getUpgrade(tenantId: string, id: string): Promise<SkillUpgradeRequest | null> {
    return this.get('skill_upgrade_requests', tenantId, id);
  }
  async decideUpgrade(input: {
    tenantId: string;
    id: string;
    decidedBy: string;
    status: 'approved' | 'rejected';
    decidedAt: string;
  }): Promise<SkillUpgradeRequest | null> {
    const result = await this.pool.query<{ body: SkillUpgradeRequest }>(
      `UPDATE skill_upgrade_requests
       SET status=$4,body=jsonb_set(jsonb_set(jsonb_set(body,'{status}',to_jsonb($4::text)),
         '{decidedBy}',to_jsonb($3::text)),'{decidedAt}',to_jsonb($5::text))
       WHERE tenant_id=$1 AND id=$2 AND status='pending'
       RETURNING body`,
      [input.tenantId, input.id, input.decidedBy, input.status, input.decidedAt]
    );
    return result.rows[0]?.body ?? this.getUpgrade(input.tenantId, input.id);
  }
  async finishUpgrade(input: {
    tenantId: string;
    id: string;
    claimId: string;
    status: 'published' | 'failed';
    revisionId?: string;
  }): Promise<SkillUpgradeRequest | null> {
    const result = await this.pool.query<{ body: SkillUpgradeRequest }>(
      `UPDATE skill_upgrade_requests
       SET status=$3,promotion_lease_until=NULL,
         body=jsonb_set(jsonb_set(jsonb_set(jsonb_set(body,'{status}',to_jsonb($3::text)),
           '{revisionId}',COALESCE(to_jsonb($4::text),'null'::jsonb)),'{promotionLeaseUntil}','null'::jsonb),
           '{promotionClaimId}','null'::jsonb)
       WHERE tenant_id=$1 AND id=$2 AND status='publishing'
         AND body->>'promotionClaimId'=$5 RETURNING body`,
      [input.tenantId, input.id, input.status, input.revisionId ?? null, input.claimId]
    );
    return result.rows[0]?.body ?? this.getUpgrade(input.tenantId, input.id);
  }
  async claimUpgrade(input: {
    tenantId: string;
    id: string;
    now: string;
    leaseUntil: string;
    claimId: string;
  }): Promise<SkillUpgradeRequest | null> {
    const result = await this.pool.query<{ body: SkillUpgradeRequest }>(
      `UPDATE skill_upgrade_requests
       SET status='publishing',promotion_lease_until=$4::timestamptz,
         body=jsonb_set(jsonb_set(jsonb_set(body,'{status}','"publishing"'::jsonb),
           '{promotionLeaseUntil}',to_jsonb($4::text)),
           '{promotionClaimId}',to_jsonb($5::text))
       WHERE tenant_id=$1 AND id=$2
         AND (status='approved' OR (status='publishing' AND promotion_lease_until<=$3::timestamptz))
       RETURNING body`,
      [input.tenantId, input.id, input.now, input.leaseUntil, input.claimId]
    );
    return result.rows[0]?.body ?? this.getUpgrade(input.tenantId, input.id);
  }
}

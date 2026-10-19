import type { SqliteOwnerDatabase } from './account-store-sqlite.js';
import type { AccountIdentityStorePort } from './account-store.js';
import { applyIdentitySqliteMigrations } from './sqlite-schema.js';

/**
 * Identity-owned facts and policy for the sync plane (EC-05). A03's sync
 * module defines the consuming ports (`CatalogAccountResolver`,
 * `HandoffGovernancePort`, `MaterialPolicyPort`, the `provenSameHuman` claim
 * input); identity cannot import that module (packages never depend on the
 * plugin composition), so every shape below is the NEUTRAL structural
 * equivalent — the composition root (A01) injects these where A03 expects the
 * port. Fail-closed everywhere: unreadable facts are a denial, never "none".
 *
 * Policy classification is tenant-kind based and matches `exit-facts.ts`:
 * personal tenants own their data end to end (I02/I08 — export, move, exit);
 * organization tenants keep resources at enterprise authority (I08/I16), so
 * authority handoffs and material transfers out of an org tenant are refused
 * by policy, not by configuration.
 */

// ---------------------------------------------------------------------------
// Structural slices of A03's shapes (assignable FROM them; never imported).

export interface GovernanceAuthorityRef {
  readonly nodeId: string;
  readonly epoch: number;
}

export interface GovernanceManifestSlice {
  readonly governance: { readonly policyRevision: number; readonly source: string };
}

export interface HandoffGovernanceDecision {
  readonly allowed: boolean;
  /** The governance revision this authority currently enforces. */
  readonly policyRevision: number;
  readonly reason?: string;
}

export interface MaterialReviewDescriptor {
  readonly tenantId: string;
  readonly createdBy: string;
  readonly name: string;
  readonly mediaType: string;
  readonly digest: string;
  readonly purpose: string;
  readonly recipients: readonly string[];
  readonly retentionUntil: string;
  readonly resourceId?: string;
  readonly sessionId?: string;
}

export type MaterialDisposition = 'migrate' | 'fixed-copy' | 'external-authority';

export interface MaterialPolicyReview {
  readonly allowed: boolean;
  readonly disposition: MaterialDisposition;
  readonly reason?: string;
}

export interface ClaimProofVerification {
  readonly provenSameHuman: boolean;
  readonly localAccountId: string;
  readonly remoteAccountId: string;
  readonly reason?: string;
}

/**
 * Live-token proof face the claim authorizer drives (ruling
 * `a01-ruling-a02-g4-g5.md` §二.3): "does this live local session token and
 * this attested remote account describe one human?" Both twins below satisfy
 * it; the authorizer only needs the structure, never the storage dialect.
 */
export interface AccountClaimProofPort {
  verifySameHuman(input: {
    localToken: string;
    remote: { accountId: string; attestedBy: string; attestation: string };
  }): Promise<ClaimProofVerification>;
}

/** How far an account-id history chain may walk (parity with the merge port). */
const ACCOUNT_HISTORY_HOP_LIMIT = 16;

/**
 * Shared identity-fact reads for the four ports: tenant policy facts and the
 * (tenant, user) → account resolution every one of them needs.
 */
class IdentityFacts {
  constructor(private readonly db: SqliteOwnerDatabase) {}

  async tenantKind(
    tenantId: string
  ): Promise<{ kind: 'personal' | 'organization'; status: string } | null> {
    const row = (
      await this.db.query('SELECT kind,status FROM identity_tenants WHERE id=?', [tenantId])
    ).rows[0];
    if (!row) return null;
    return {
      kind: String(row['kind']) === 'personal' ? 'personal' : 'organization',
      status: String(row['status'])
    };
  }

  /**
   * Which verified account a (tenant, user) acts as: an active user, an
   * active linked membership, an account row — then the merge-history chain
   * to the surviving account when that row was merged (I19: historical ids
   * never dangle). Null otherwise; never a guess.
   */
  async resolveAccountId(tenantId: string, userId: string): Promise<string | null> {
    const row = (
      await this.db.query(
        `SELECT a.id AS account_id,a.status AS status
         FROM identity_users u
         JOIN identity_account_memberships m ON m.user_id=u.id AND m.status='linked'
         JOIN identity_accounts a ON a.id=m.account_id
         WHERE u.id=? AND u.tenant_id=? AND u.status='active'`,
        [userId, tenantId]
      )
    ).rows[0];
    if (!row) return null;
    let accountId = String(row['account_id']);
    let status = String(row['status']);
    for (let hop = 0; hop < ACCOUNT_HISTORY_HOP_LIMIT && status === 'merged'; hop += 1) {
      const next = (
        await this.db.query(
          'SELECT new_account_id FROM identity_account_id_history WHERE old_account_id=?',
          [accountId]
        )
      ).rows[0];
      if (!next) return null;
      accountId = String(next['new_account_id']);
      const survivor = (
        await this.db.query('SELECT status FROM identity_accounts WHERE id=?', [accountId])
      ).rows[0];
      if (!survivor) return null;
      status = String(survivor['status']);
    }
    return status === 'active' ? accountId : null;
  }

  /**
   * Monotone per-tenant policy revision: the count of audit rows the identity
   * authority recorded for the tenant. Audit rows only append, so the number
   * never regresses, and every identity-side governance event (space
   * provisioning, pairing, role changes, claim proofs…) moves it forward —
   * a sealed handoff whose policy facts changed mid-flight re-verifies
   * against a strictly higher revision.
   */
  async policyRevision(tenantId: string): Promise<number> {
    const row = (
      await this.db.query('SELECT count(*) AS n FROM identity_audit_log WHERE tenant_id=?', [
        tenantId
      ])
    ).rows[0];
    return Number(row?.['n'] ?? 0);
  }
}

/**
 * A03 `CatalogAccountResolver` (personal model-catalog preferences are
 * account-scoped). Without a resolution the catalog fails closed
 * (`modelhub_unauthorized`); this adapter is that resolution.
 */
export class SqliteCatalogAccountResolver {
  private constructor(private readonly facts: IdentityFacts) {}

  static async open(db: SqliteOwnerDatabase): Promise<SqliteCatalogAccountResolver> {
    await applyIdentitySqliteMigrations(db);
    return new SqliteCatalogAccountResolver(new IdentityFacts(db));
  }

  resolveAccountId(tenantId: string, userId: string): Promise<string | null> {
    return this.facts.resolveAccountId(tenantId, userId);
  }
}

/**
 * A03 `HandoffGovernancePort` — re-verified at every authority-handoff
 * activation, never cached. Policy:
 * - unknown or suspended tenant → deny (fail-closed, revision still reported);
 * - personal tenant → allow: the owner may move their own resource authority;
 * - organization tenant → deny `enterprise_authority`: enterprise resources
 *   keep enterprise authority (I08/I16); an enterprise-approved transfer
 *   would arrive as an explicit enterprise surface, which does not exist yet.
 */
export class SqliteHandoffGovernance {
  private constructor(private readonly facts: IdentityFacts) {}

  static async open(db: SqliteOwnerDatabase): Promise<SqliteHandoffGovernance> {
    await applyIdentitySqliteMigrations(db);
    return new SqliteHandoffGovernance(new IdentityFacts(db));
  }

  async verify(input: {
    tenantId: string;
    resourceKind: string;
    resourceId: string;
    target: GovernanceAuthorityRef;
    manifest: GovernanceManifestSlice;
  }): Promise<HandoffGovernanceDecision> {
    const tenant = await this.facts.tenantKind(input.tenantId);
    const revision = await this.facts.policyRevision(input.tenantId);
    if (!tenant) return { allowed: false, policyRevision: 0, reason: 'unknown_tenant' };
    if (tenant.status === 'suspended') {
      return { allowed: false, policyRevision: revision, reason: 'tenant_suspended' };
    }
    if (tenant.kind === 'organization') {
      return { allowed: false, policyRevision: revision, reason: 'enterprise_authority' };
    }
    return { allowed: true, policyRevision: revision };
  }
}

/**
 * Query executor the cloud twin reads identity facts through. Structurally
 * satisfied by the storage PG pool (and any transaction-scoped client), so
 * business SQL stays inside the domain adapter (S25) while A01 composes the
 * executor — dialect is PostgreSQL ($n placeholders) by name and by truth.
 */
export interface PgIdentityQueryExecutor {
  query(sql: string, params?: readonly unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

/**
 * Cloud twin of `SqliteHandoffGovernance` (A01 §10: 云端激活现在无治理门 —
 * this closes that gap for PG-hosted SyncService runtimes). Same decision
 * table, re-verified at every activation, never cached:
 * - unknown tenant → deny `unknown_tenant` (revision still reported);
 * - non-active tenant → deny `tenant_suspended` — PG statuses are the
 *   active/suspended pair today (0061 CHECK); the check is written as "only
 *   'active' allows" so any future status widening stays fail-closed;
 * - personal tenant → allow: the owner may move their own resource authority;
 * - organization tenant → deny `enterprise_authority` (I08/I16);
 * - any other kind ('team' is a live value per migration 0083; legacy NULLs
 *   may predate 0073) → deny `tenant_kind_not_governed`: activation authority
 *   is granted only to a PROVEN personal tenant, never by elimination.
 *
 * The monotone policy revision is the tenant's PG audit-row count (append-only
 * `identity_audit_log`, same invariant as the SQLite face): every identity
 * governance event moves a sealed handoff's re-verification strictly forward.
 */
export class PgHandoffGovernance {
  constructor(private readonly exec: PgIdentityQueryExecutor) {}

  async policyRevision(tenantId: string): Promise<number> {
    const row = (
      await this.exec.query(
        'SELECT count(*)::int AS n FROM identity_audit_log WHERE tenant_id=$1',
        [tenantId]
      )
    ).rows[0];
    return Number(row?.['n'] ?? 0);
  }

  async verify(input: {
    tenantId: string;
    resourceKind: string;
    resourceId: string;
    target: GovernanceAuthorityRef;
    manifest: GovernanceManifestSlice;
  }): Promise<HandoffGovernanceDecision> {
    const tenant = (
      await this.exec.query('SELECT kind, status FROM identity_tenants WHERE id=$1', [
        input.tenantId
      ])
    ).rows[0];
    const revision = await this.policyRevision(input.tenantId);
    if (!tenant) return { allowed: false, policyRevision: 0, reason: 'unknown_tenant' };
    if (String(tenant['status']) !== 'active') {
      return { allowed: false, policyRevision: revision, reason: 'tenant_suspended' };
    }
    const kind =
      tenant['kind'] === null || tenant['kind'] === undefined ? null : String(tenant['kind']);
    if (kind === 'personal') return { allowed: true, policyRevision: revision };
    if (kind === 'organization') {
      return { allowed: false, policyRevision: revision, reason: 'enterprise_authority' };
    }
    return { allowed: false, policyRevision: revision, reason: 'tenant_kind_not_governed' };
  }
}

/**
 * A03 `MaterialPolicyPort` — the source policy for EC-05a single material
 * transfers. Policy:
 * - unknown/suspended tenant → deny; unresolved creator (no active verified
 *   account for the (tenant, user)) → deny: bytes never move under an
 *   identity the authority cannot confirm;
 * - nonsense retention windows (unparseable or already past) → deny;
 * - personal tenant → allow as `fixed-copy`: EC-05a moves bytes, never
 *   authority (that is EC-05c, governed above);
 * - organization tenant → deny `external-authority` (I08/I16).
 */
export class SqliteMaterialPolicy {
  private constructor(
    private readonly facts: IdentityFacts,
    private readonly now: () => Date
  ) {}

  static async open(
    db: SqliteOwnerDatabase,
    options: { now?: () => Date } = {}
  ): Promise<SqliteMaterialPolicy> {
    await applyIdentitySqliteMigrations(db);
    return new SqliteMaterialPolicy(new IdentityFacts(db), options.now ?? (() => new Date()));
  }

  async review(descriptor: MaterialReviewDescriptor): Promise<MaterialPolicyReview> {
    const deny = (reason: string): MaterialPolicyReview => ({
      allowed: false,
      disposition: 'external-authority',
      reason
    });
    const tenant = await this.facts.tenantKind(descriptor.tenantId);
    if (!tenant) return deny('unknown_tenant');
    if (tenant.status === 'suspended') return deny('tenant_suspended');
    const account = await this.facts.resolveAccountId(descriptor.tenantId, descriptor.createdBy);
    if (!account) return deny('creator_unresolved');
    const until = Date.parse(descriptor.retentionUntil);
    if (!Number.isFinite(until) || until <= this.now().getTime()) {
      return deny('invalid_retention');
    }
    if (tenant.kind === 'organization') return deny('enterprise_authority');
    return { allowed: true, disposition: 'fixed-copy' };
  }
}

/**
 * The A02 judgment behind A03's `provenSameHuman` claim input (I14 first
 * cloud claim / dual-account conflict): A03 never decides identity itself.
 *
 * What this judgment IS: the caller presented a LIVE proof for the local
 * account (a session token resolving through the account authority) plus a
 * complete remote attestation naming the cloud account and the authority that
 * attested it. What it deliberately IS NOT: verification of the cloud side —
 * the attestation's authenticity is the transporting channel's guarantee
 * (A01's authenticated route; the cloud authority checks its own account
 * state), and identity records `attestedBy` in the audit trail rather than
 * trusting the blob. Incomplete evidence → `provenSameHuman: false` with a
 * reason; A03's claim plan then refuses (`unproven-identity`), isolating the
 * conflict instead of auto-swapping ids.
 */
export class SqliteAccountClaimProofs implements AccountClaimProofPort {
  private constructor(
    private readonly db: SqliteOwnerDatabase,
    private readonly accounts: AccountIdentityStorePort,
    private readonly now: () => Date
  ) {}

  static async open(
    db: SqliteOwnerDatabase,
    options: { accounts: AccountIdentityStorePort; now?: () => Date }
  ): Promise<SqliteAccountClaimProofs> {
    await applyIdentitySqliteMigrations(db);
    return new SqliteAccountClaimProofs(db, options.accounts, options.now ?? (() => new Date()));
  }

  async verifySameHuman(input: {
    localToken: string;
    remote: { accountId: string; attestedBy: string; attestation: string };
  }): Promise<ClaimProofVerification> {
    const principal = await this.accounts.resolve(input.localToken);
    if (!principal) {
      return {
        provenSameHuman: false,
        localAccountId: '',
        remoteAccountId: input.remote.accountId,
        reason: 'local_proof_invalid'
      };
    }
    const localAccountId = principal.authentication.accountId;
    return this.recordProofAndDecide(localAccountId, input.remote);
  }

  /** Shared tail of both entries: attestation completeness, audit row, verdict. */
  private async recordProofAndDecide(
    localAccountId: string,
    remote: { accountId: string; attestedBy: string; attestation: string }
  ): Promise<ClaimProofVerification> {
    if (!remote.accountId || !remote.attestedBy || !remote.attestation) {
      return {
        provenSameHuman: false,
        localAccountId,
        remoteAccountId: remote.accountId,
        reason: 'remote_attestation_missing'
      };
    }
    // Evidence trail without storing transport material: who attested what,
    // never the blob itself.
    const now = this.now().toISOString();
    await this.db.transaction([
      {
        sql: "INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES ('',NULL,'account',?,'account.claim.proof','account',?,?,?)",
        params: [
          localAccountId,
          remote.accountId,
          JSON.stringify({ attestedBy: remote.attestedBy }),
          now
        ]
      }
    ]);
    return { provenSameHuman: true, localAccountId, remoteAccountId: remote.accountId };
  }

  /**
   * Principal entry for claim planning (A03 request 2026-10-18: the plan route
   * must not trust a body-carried `provenSameHuman` boolean). The principal is
   * derived by the ROUTE from the authenticated session — the same authority a
   * live token would resolve through — so this stays a live proof while never
   * putting a bearer token into a request body (§9.3). Identity re-verifies
   * the account facts it owns before attesting: unknown account, non-active
   * account, or an account with no linked membership in the named tenant is a
   * typed denial, never a guess. Remote-side semantics are identical to
   * `verifySameHuman`: completeness of the attestation triple only; the blob's
   * authenticity is the transporting channel's guarantee, recorded not
   * trusted.
   */
  async verifySameHumanForPrincipal(input: {
    tenantId: string;
    principal: { type: string; id: string };
    remote: { accountId: string; attestedBy: string; attestation: string };
  }): Promise<ClaimProofVerification> {
    if (input.principal.type !== 'account' || !input.principal.id) {
      return {
        provenSameHuman: false,
        localAccountId: input.principal?.id ?? '',
        remoteAccountId: input.remote.accountId,
        reason: 'principal_kind_unsupported'
      };
    }
    const localAccountId = input.principal.id;
    const account = (
      await this.db.query('SELECT status FROM identity_accounts WHERE id=?', [localAccountId])
    ).rows[0];
    if (!account) {
      return {
        provenSameHuman: false,
        localAccountId,
        remoteAccountId: input.remote.accountId,
        reason: 'local_account_unknown'
      };
    }
    if (String(account['status']) !== 'active') {
      return {
        provenSameHuman: false,
        localAccountId,
        remoteAccountId: input.remote.accountId,
        reason: 'local_account_inactive'
      };
    }
    const membership = (
      await this.db.query(
        "SELECT 1 AS ok FROM identity_account_memberships WHERE account_id=? AND tenant_id=? AND status='linked'",
        [localAccountId, input.tenantId]
      )
    ).rows[0];
    if (!membership) {
      return {
        provenSameHuman: false,
        localAccountId,
        remoteAccountId: input.remote.accountId,
        reason: 'local_account_not_in_tenant'
      };
    }
    return this.recordProofAndDecide(localAccountId, input.remote);
  }
}

/**
 * Neutral port for the claim-plan proof gate (A03 request 2026-10-18): the
 * plan route derives the principal from the authenticated session and calls
 * THIS authority instead of trusting a body-carried boolean. The route uses
 * the returned `provenSameHuman` to override the DTO field; a composition
 * without a proofs provider must refuse claim planning outright. Only
 * 'account' principals name a human account here — every other kind is a
 * typed denial (service accounts and devices never prove same-human).
 */
export interface AccountClaimPrincipalProofPort {
  verifySameHumanForPrincipal(input: {
    tenantId: string;
    principal: { type: string; id: string };
    remote: { accountId: string; attestedBy: string; attestation: string };
  }): Promise<ClaimProofVerification>;
}

/**
 * Cloud twin of the SQLite proof face: same decision table over the PG
 * identity authority (`identity_accounts` / `identity_account_memberships`),
 * same single audit row in `identity_audit_log`. Read-then-audit only — no
 * claim state, no merge side effects; `authorizeClaim` stays the only merge
 * driver and must never be called from a read-only plan route.
 */
export class PgAccountClaimProofs implements AccountClaimPrincipalProofPort, AccountClaimProofPort {
  private readonly accounts: AccountIdentityStorePort | undefined;
  private readonly now: () => Date;

  constructor(
    private readonly exec: PgIdentityQueryExecutor,
    options: { accounts?: AccountIdentityStorePort; now?: () => Date } = {}
  ) {
    this.accounts = options.accounts;
    this.now = options.now ?? (() => new Date());
  }

  /**
   * Live-token entry (the authorizer's `verifySameHuman`). The PG twin needs
   * the session authority because a token is not a row: without a resolver a
   * claim can never be authorized, so the absence is a typed denial — exactly
   * the verdict an unresolvable token gets — never an implicit pass.
   */
  async verifySameHuman(input: {
    localToken: string;
    remote: { accountId: string; attestedBy: string; attestation: string };
  }): Promise<ClaimProofVerification> {
    const principal = this.accounts ? await this.accounts.resolve(input.localToken) : null;
    if (!principal) {
      return {
        provenSameHuman: false,
        localAccountId: '',
        remoteAccountId: input.remote.accountId,
        reason: 'local_proof_invalid'
      };
    }
    return this.recordProofAndDecide(principal.authentication.accountId, input.remote);
  }

  async verifySameHumanForPrincipal(input: {
    tenantId: string;
    principal: { type: string; id: string };
    remote: { accountId: string; attestedBy: string; attestation: string };
  }): Promise<ClaimProofVerification> {
    if (input.principal.type !== 'account' || !input.principal.id) {
      return {
        provenSameHuman: false,
        localAccountId: input.principal?.id ?? '',
        remoteAccountId: input.remote.accountId,
        reason: 'principal_kind_unsupported'
      };
    }
    const localAccountId = input.principal.id;
    const account = (
      await this.exec.query('SELECT status FROM identity_accounts WHERE id=$1', [localAccountId])
    ).rows[0];
    if (!account) {
      return {
        provenSameHuman: false,
        localAccountId,
        remoteAccountId: input.remote.accountId,
        reason: 'local_account_unknown'
      };
    }
    if (String(account['status']) !== 'active') {
      return {
        provenSameHuman: false,
        localAccountId,
        remoteAccountId: input.remote.accountId,
        reason: 'local_account_inactive'
      };
    }
    const membership = (
      await this.exec.query(
        "SELECT 1 AS ok FROM identity_account_memberships WHERE account_id=$1 AND tenant_id=$2 AND status='linked'",
        [localAccountId, input.tenantId]
      )
    ).rows[0];
    if (!membership) {
      return {
        provenSameHuman: false,
        localAccountId,
        remoteAccountId: input.remote.accountId,
        reason: 'local_account_not_in_tenant'
      };
    }
    return this.recordProofAndDecide(localAccountId, input.remote);
  }

  /** Shared tail of both entries: attestation completeness, audit row, verdict. */
  private async recordProofAndDecide(
    localAccountId: string,
    remote: { accountId: string; attestedBy: string; attestation: string }
  ): Promise<ClaimProofVerification> {
    if (!remote.accountId || !remote.attestedBy || !remote.attestation) {
      return {
        provenSameHuman: false,
        localAccountId,
        remoteAccountId: remote.accountId,
        reason: 'remote_attestation_missing'
      };
    }
    // Evidence trail without storing transport material; column-for-column
    // mirror of the SQLite row (tenant_id '', account-kind actor, payload
    // names the attester, never the blob).
    await this.exec.query(
      `INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
       VALUES ('',NULL,'account',$1,'account.claim.proof','account',$2,$3,$4)`,
      [
        localAccountId,
        remote.accountId,
        JSON.stringify({ attestedBy: remote.attestedBy }),
        this.now().toISOString()
      ]
    );
    return { provenSameHuman: true, localAccountId, remoteAccountId: remote.accountId };
  }
}

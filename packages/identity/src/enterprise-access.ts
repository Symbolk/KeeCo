import type { Pool, PoolClient } from 'pg';
import { newEntityId } from '@keeco/ids';
import {
  readResourceAuthenticatedAccount,
  type ResourceAuthentication
} from './resource-authentication.js';

type Database = Pool | PoolClient;
export type EnterpriseClient = 'web' | 'desktop';
export interface EnterpriseAccessPolicy {
  id: string;
  tenant_id: string;
  status: 'draft' | 'verified' | 'enabled' | 'disabled';
  model_ids: string[];
  clients: EnterpriseClient[];
  member_ids: string[];
  all_members: boolean;
  lifetime_hours: number;
  revision: number;
  epoch: number;
}
export class EnterpriseAccessError extends Error {
  constructor(
    readonly code: string,
    readonly statusCode = 403
  ) {
    super(code);
  }
}
export const enterpriseClientOf = (proof: ResourceAuthentication) =>
  proof.kind === 'account-session'
    ? { kind: 'web' as const, id: proof.sessionId }
    : { kind: 'desktop' as const, id: proof.deviceId };

export async function readEnterprisePolicy(db: Database, tenantId: string, lock = false) {
  return (
    (
      await db.query<EnterpriseAccessPolicy>(
        `SELECT * FROM identity_enterprise_access_policies WHERE tenant_id=$1 ${lock ? 'FOR UPDATE' : ''}`,
        [tenantId]
      )
    ).rows[0] ?? null
  );
}

async function eligible(
  db: Database,
  policy: EnterpriseAccessPolicy,
  accountId: string,
  kind: EnterpriseClient,
  lock = false
) {
  if (policy.status !== 'enabled' || !policy.clients.includes(kind)) return false;
  return Boolean(
    (
      await db.query(
        `SELECT 1 FROM identity_account_memberships m
     JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id AND u.status='active'
     JOIN identity_tenants t ON t.id=m.tenant_id AND t.status='active' AND NOT t.sso_required
     WHERE m.account_id=$1 AND m.tenant_id=$2 AND m.status='linked'
       AND ($3::boolean OR u.id=ANY($4::text[])) ${lock ? 'FOR SHARE OF m,u,t' : ''}`,
        [accountId, policy.tenant_id, policy.all_members, policy.member_ids]
      )
    ).rowCount
  );
}

/** Extra ceiling, never a replacement for model grants. Unenrolled legacy
 * enterprises retain their old policy; enrollment cannot be removed via API. */
export async function enterpriseModelConsentAllowed(
  db: Database,
  proof: ResourceAuthentication | undefined,
  tenantId: string,
  modelId: string
): Promise<boolean> {
  const policy = await readEnterprisePolicy(db, tenantId);
  if (!policy) return true;
  if (!proof || !(await readResourceAuthenticatedAccount(db, proof))) return false;
  const client = enterpriseClientOf(proof);
  if (
    !policy.model_ids.includes(modelId) ||
    !(await eligible(db, policy, proof.accountId, client.kind))
  )
    return false;
  return Boolean(
    (
      await db.query(
        `SELECT 1 FROM identity_enterprise_model_consents
     WHERE policy_id=$1 AND account_id=$2 AND client_kind=$3 AND client_id=$4 AND model_id=$5
       AND epoch=$6 AND revoked_at IS NULL AND expires_at>now()
       AND created_at+($7::int*interval '1 hour')>now()`,
        [
          policy.id,
          proof.accountId,
          client.kind,
          client.id,
          modelId,
          policy.epoch,
          policy.lifetime_hours
        ]
      )
    ).rowCount
  );
}

export async function enterpriseConsentTarget(
  db: Database,
  proof: ResourceAuthentication,
  deviceId?: string,
  lock = false
) {
  if (!(await readResourceAuthenticatedAccount(db, proof)))
    throw new EnterpriseAccessError('authentication_required', 401);
  if (!deviceId) return enterpriseClientOf(proof);
  if (proof.kind !== 'account-session') throw new EnterpriseAccessError('web_login_required');
  const device = (
    await db.query<{ name: string }>(
      `SELECT d.user_agent AS name FROM identity_login_devices d
     WHERE d.id=$1 AND d.account_id=$2 AND d.blocked_at IS NULL
       AND EXISTS (SELECT 1 FROM identity_device_credential_generations g
         WHERE g.device_id=d.id AND g.retired_at IS NULL AND g.issued_via LIKE 'pairing:%'
         AND (g.expires_at IS NULL OR g.expires_at>now())) ${lock ? 'FOR SHARE OF d' : ''}`,
      [deviceId, proof.accountId]
    )
  ).rows[0];
  if (!device) throw new EnterpriseAccessError('device_not_owned');
  return { kind: 'desktop' as const, id: deviceId };
}

export class EnterpriseAccessService {
  constructor(private readonly pool: Pool) {}

  async consent(input: {
    proof: ResourceAuthentication;
    deviceId?: string;
    tenantId: string;
    modelIds: string[];
    revision: number;
    canUseModel(db: Database, modelId: string): Promise<boolean>;
  }) {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      // Match administrative tenant -> policy lock ordering, and hold the
      // target device through issuance so blocking cannot race a new grant.
      await db.query('SELECT id FROM identity_tenants WHERE id=$1 FOR SHARE', [input.tenantId]);
      const policy = await readEnterprisePolicy(db, input.tenantId, true);
      if (!policy || policy.revision !== input.revision)
        throw new EnterpriseAccessError('policy_changed', 409);
      const target = await enterpriseConsentTarget(db, input.proof, input.deviceId, true);
      if (!(await eligible(db, policy, input.proof.accountId, target.kind, true)))
        throw new EnterpriseAccessError('enterprise_access_denied');
      for (const modelId of input.modelIds) {
        if (!policy.model_ids.includes(modelId) || !(await input.canUseModel(db, modelId)))
          throw new EnterpriseAccessError('resource_not_authorized');
        // Expired consent is a new explicit consent. Live unchanged consent is
        // reused without silently extending its lifetime.
        await db.query(
          `UPDATE identity_enterprise_model_consents SET revoked_at=now()
          WHERE policy_id=$1 AND account_id=$2 AND client_kind=$3 AND client_id=$4 AND model_id=$5
          AND revoked_at IS NULL AND (epoch<>$6 OR expires_at<=now()
            OR created_at+($7::int*interval '1 hour')<=now())`,
          [
            policy.id,
            input.proof.accountId,
            target.kind,
            target.id,
            modelId,
            policy.epoch,
            policy.lifetime_hours
          ]
        );
        await db.query(
          `INSERT INTO identity_enterprise_model_consents
          (id,policy_id,account_id,client_kind,client_id,model_id,epoch,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,now()+($8::int*interval '1 hour'))
          ON CONFLICT (policy_id,account_id,client_kind,client_id,model_id) WHERE revoked_at IS NULL DO NOTHING`,
          [
            newEntityId(),
            policy.id,
            input.proof.accountId,
            target.kind,
            target.id,
            modelId,
            policy.epoch,
            policy.lifetime_hours
          ]
        );
      }
      // Recheck source and target after validation. Resource execution repeats
      // all checks, including member/resource changes racing this transaction.
      await enterpriseConsentTarget(db, input.proof, input.deviceId);
      await this.audit(
        db,
        input.tenantId,
        input.proof.accountId,
        'enterprise.consent.issue',
        policy.id,
        { clientKind: target.kind, clientId: target.id, modelIds: input.modelIds }
      );
      await db.query('COMMIT');
      return { state: 'granted' as const };
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  }

  async revoke(proof: ResourceAuthentication, grantId: string) {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      if (!(await readResourceAuthenticatedAccount(db, proof)))
        throw new EnterpriseAccessError('authentication_required', 401);
      const grant = (
        await db.query<{ policy_id: string }>(
          'SELECT policy_id FROM identity_enterprise_model_consents WHERE id=$1 AND account_id=$2',
          [grantId, proof.accountId]
        )
      ).rows[0];
      if (!grant) throw new EnterpriseAccessError('grant_not_found', 404);
      const policy = (
        await db.query<EnterpriseAccessPolicy>(
          'SELECT * FROM identity_enterprise_access_policies WHERE id=$1 FOR UPDATE',
          [grant.policy_id]
        )
      ).rows[0]!;
      await db.query(
        'UPDATE identity_enterprise_model_consents SET revoked_at=COALESCE(revoked_at,now()) WHERE id=$1',
        [grantId]
      );
      await this.audit(
        db,
        policy.tenant_id,
        proof.accountId,
        'enterprise.consent.revoke',
        grantId,
        {}
      );
      await db.query('COMMIT');
      return { state: 'revoked' as const, serverConfirmed: true };
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  }

  async audit(
    db: Database,
    tenantId: string,
    accountId: string,
    action: string,
    resourceId: string,
    payload: Record<string, unknown>
  ) {
    await db.query(
      `INSERT INTO identity_audit_log(tenant_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
      VALUES($1,'account',$2,$3,'enterprise_access',$4,$5,now())`,
      [tenantId, accountId, action, resourceId, JSON.stringify(payload)]
    );
  }
}

import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { isEntityId, newEntityId } from '@keeco/ids';
import {
  EnterpriseAccessService,
  EnterpriseAccessError,
  enterpriseConsentTarget,
  readEnterprisePolicy,
  readResourceIdentity,
  readResourceAuthenticatedAccount,
  type AccountIdentityStorePort,
  type EnterpriseAccessPolicy
} from '@keeco/identity';

const reference = z.string().min(1).max(256);
const ids = z
  .array(reference)
  .max(200)
  .transform((values) => [...new Set(values)]);
const revisionInput = z.strictObject({ revision: z.number().int().min(0) });
const policyInput = revisionInput.extend({
  modelIds: ids,
  clients: z
    .array(z.enum(['web', 'desktop']))
    .min(1)
    .max(2),
  memberIds: ids,
  allMembers: z.boolean(),
  lifetimeHours: z.number().int().min(1).max(720)
});
const targetInput = z.strictObject({ deviceId: z.string().refine(isEntityId).optional() });
const policyView = (p: EnterpriseAccessPolicy | null) =>
  p
    ? {
        id: p.id,
        tenantId: p.tenant_id,
        status: p.status,
        modelIds: p.model_ids,
        clients: p.clients,
        memberIds: p.member_ids,
        allMembers: p.all_members,
        lifetimeHours: p.lifetime_hours,
        revision: p.revision
      }
    : null;

export function registerEnterpriseAccess(
  app: FastifyInstance,
  deps: {
    pool: Pool;
    accounts: Pick<AccountIdentityStorePort, 'resolve'>;
    readCookie(request: FastifyRequest): string | null;
    resolveManager(request: FastifyRequest): { tenantId: string; userId: string } | null;
    authorize(actor: { tenantId: string; userId: string }, permission: string): Promise<boolean>;
  }
) {
  const service = new EnterpriseAccessService(deps.pool);
  const origin = (request: FastifyRequest) => {
    if (request.headers.origin !== `${request.protocol}://${request.host}`)
      throw new EnterpriseAccessError('origin_mismatch');
  };
  const principal = async (request: FastifyRequest) => {
    const result = await deps.accounts.resolve(deps.readCookie(request) ?? '');
    if (!result) throw new EnterpriseAccessError('authentication_required', 401);
    return result;
  };
  const manager = async (request: FastifyRequest) => {
    const actor = deps.resolveManager(request);
    if (!actor || !(await deps.authorize(actor, 'user.create')))
      throw new EnterpriseAccessError('management_required');
    if (
      !(
        await deps.pool.query(
          "SELECT 1 FROM identity_tenants WHERE id=$1 AND kind='organization' AND status='active'",
          [actor.tenantId]
        )
      ).rowCount
    )
      throw new EnterpriseAccessError('enterprise_required');
    return actor;
  };
  const models = async (tenantId: string) =>
    (
      await deps.pool.query<{ id: string; name: string; ready: boolean }>(
        `SELECT m.id,m.display_name name,(m.status='enabled' AND p.status='active' AND p.credential_ref IS NOT NULL
      AND EXISTS (SELECT 1 FROM model_routes r WHERE r.model_catalog_id=m.id AND r.tenant_id=m.tenant_id AND r.status='enabled')) ready
     FROM models m JOIN model_providers p ON p.id=m.provider_id AND p.tenant_id=m.tenant_id
     WHERE m.tenant_id=$1 AND m.owner_user_id IS NULL AND NOT m.deleted ORDER BY m.display_name,m.id`,
        [tenantId]
      )
    ).rows;
  const wrap =
    (handler: (request: FastifyRequest) => Promise<unknown>) =>
    async (request: FastifyRequest, reply: import('fastify').FastifyReply) => {
      reply.header('Cache-Control', 'no-store');
      try {
        return await handler(request);
      } catch (error) {
        if (error instanceof z.ZodError)
          return reply
            .code(400)
            .send({ error: { code: 'invalid_request', message: '请检查所选资源及配置。' } });
        if (error instanceof EnterpriseAccessError)
          return reply.code(error.statusCode).send({
            error: {
              code: error.code,
              message:
                (
                  {
                    policy_changed: '配置已变化，请刷新后重新确认。',
                    configuration_incomplete: '请至少选择一个可用模型及成员范围。',
                    enterprise_access_denied: '企业尚未允许此成员或客户端使用。',
                    device_not_owned: '设备不可用或不属于当前账号。',
                    resource_not_authorized: '此资源已不可用或未获企业批准。',
                    authentication_required: '请先登录 KeeCo。',
                    management_required: '需要有效的企业管理权限。'
                  } as Record<string, string>
                )[error.code] ?? '操作未完成，请刷新后检查授权状态。'
            }
          });
        throw error;
      }
    };

  app.get(
    '/api/v1/settings/enterprise-access',
    wrap(async (request) => {
      const actor = await manager(request);
      return {
        policy: policyView(await readEnterprisePolicy(deps.pool, actor.tenantId)),
        models: await models(actor.tenantId),
        members: (
          await deps.pool.query(
            "SELECT id,display_name AS name FROM identity_users WHERE tenant_id=$1 AND status='active' ORDER BY display_name,id",
            [actor.tenantId]
          )
        ).rows
      };
    })
  );
  for (const action of ['save', 'verify', 'enable', 'disable'] as const)
    app.post(
      `/api/v1/settings/enterprise-access/${action}`,
      wrap(async (request) => {
        origin(request);
        const actor = await manager(request);
        const account = await principal(request);
        const body = (action === 'save' ? policyInput : revisionInput).parse(request.body);
        const db = await deps.pool.connect();
        try {
          await db.query('BEGIN');
          // Serialize first creation as well as edits. Configuration writes never
          // delete enrollment and never permit a stale editor to overwrite it.
          await db.query('SELECT id FROM identity_tenants WHERE id=$1 FOR UPDATE', [
            actor.tenantId
          ]);
          if (!(await readResourceAuthenticatedAccount(db, account.authentication)))
            throw new EnterpriseAccessError('authentication_required', 401);
          await manager(request);
          let current = await readEnterprisePolicy(db, actor.tenantId, true);
          if ((current?.revision ?? 0) !== body.revision)
            throw new EnterpriseAccessError('policy_changed', 409);
          if (action === 'save') {
            const input = policyInput.parse(body);
            const available = await models(actor.tenantId);
            if (input.modelIds.some((id) => !available.some((m) => m.id === id)))
              throw new EnterpriseAccessError('resource_not_authorized');
            if (
              input.memberIds.length &&
              (
                await db.query(
                  "SELECT id FROM identity_users WHERE tenant_id=$1 AND status='active' AND id=ANY($2::text[])",
                  [actor.tenantId, input.memberIds]
                )
              ).rowCount !== input.memberIds.length
            )
              throw new EnterpriseAccessError('enterprise_access_denied');
            current = (
              await db.query<EnterpriseAccessPolicy>(
                `INSERT INTO identity_enterprise_access_policies
          (id,tenant_id,status,model_ids,clients,member_ids,all_members,lifetime_hours)
          VALUES($1,$2,'draft',$3,$4,$5,$6,$7)
          ON CONFLICT(tenant_id) DO UPDATE SET status='draft',model_ids=$3,clients=$4,member_ids=$5,all_members=$6,lifetime_hours=$7,
            revision=identity_enterprise_access_policies.revision+1,updated_at=now() RETURNING *`,
                [
                  current?.id ?? newEntityId(),
                  actor.tenantId,
                  JSON.stringify(input.modelIds),
                  JSON.stringify(input.clients),
                  JSON.stringify(input.memberIds),
                  input.allMembers,
                  input.lifetimeHours
                ]
              )
            ).rows[0]!;
            // A removed resource/client/member must not regain an old consent when
            // an administrator adds it back later. Unchanged grants survive edits.
            await db.query(
              `UPDATE identity_enterprise_model_consents g SET revoked_at=now()
          WHERE g.policy_id=$1 AND g.revoked_at IS NULL AND
          (NOT(g.model_id=ANY($2::text[])) OR NOT(g.client_kind=ANY($3::text[])) OR NOT EXISTS
            (SELECT 1 FROM identity_account_memberships m JOIN identity_users u ON u.id=m.user_id AND u.status='active'
             WHERE m.account_id=g.account_id AND m.tenant_id=$4 AND m.status='linked'
               AND ($5::boolean OR u.id=ANY($6::text[]))))`,
              [
                current.id,
                input.modelIds,
                input.clients,
                actor.tenantId,
                input.allMembers,
                input.memberIds
              ]
            );
            // Shortening is durable; a later longer policy must not resurrect or
            // silently extend an already issued consent.
            await db.query(
              `UPDATE identity_enterprise_model_consents SET
          expires_at=LEAST(expires_at,created_at+($2::int*interval '1 hour'))
          WHERE policy_id=$1 AND revoked_at IS NULL`,
              [current.id, input.lifetimeHours]
            );
          } else {
            if (!current) throw new EnterpriseAccessError('configuration_incomplete', 409);
            if (action === 'verify') {
              const ready = await models(actor.tenantId);
              if (
                !current.model_ids.length ||
                (!current.all_members && !current.member_ids.length) ||
                current.model_ids.some(
                  (id) => !ready.some((model) => model.id === id && model.ready)
                )
              )
                throw new EnterpriseAccessError('configuration_incomplete', 409);
              if (current.status !== 'draft')
                throw new EnterpriseAccessError('policy_changed', 409);
            }
            if (action === 'enable' && current.status !== 'verified')
              throw new EnterpriseAccessError('policy_changed', 409);
            current = (
              await db.query<EnterpriseAccessPolicy>(
                `UPDATE identity_enterprise_access_policies SET status=$2,revision=revision+1,
          epoch=epoch+$3,updated_at=now() WHERE id=$1 RETURNING *`,
                [
                  current.id,
                  action === 'verify' ? 'verified' : action === 'enable' ? 'enabled' : 'disabled',
                  action === 'disable' ? 1 : 0
                ]
              )
            ).rows[0]!;
            if (action === 'disable')
              await db.query(
                'UPDATE identity_enterprise_model_consents SET revoked_at=COALESCE(revoked_at,now()) WHERE policy_id=$1',
                [current.id]
              );
          }
          await service.audit(
            db,
            actor.tenantId,
            account.authentication.accountId,
            `enterprise.policy.${action}`,
            current.id,
            { revision: current.revision }
          );
          await db.query('COMMIT');
          return { policy: policyView(current) };
        } catch (error) {
          await db.query('ROLLBACK');
          throw error;
        } finally {
          db.release();
        }
      })
    );

  app.get(
    '/api/v1/account/enterprise-access',
    wrap(async (request) => {
      const account = await principal(request);
      const input = targetInput.parse(request.query);
      const target = await enterpriseConsentTarget(
        deps.pool,
        account.authentication,
        input.deviceId
      );
      const identity = await readResourceIdentity(deps.pool, { account: account.authentication });
      const enterprises = [];
      for (const member of identity?.members ?? []) {
        if (member.kind !== 'organization') continue;
        const policy = await readEnterprisePolicy(deps.pool, member.tenant_id);
        const eligible =
          policy?.status === 'enabled' &&
          policy.clients.includes(target.kind) &&
          (policy.all_members || policy.member_ids.includes(member.id));
        enterprises.push({
          id: member.tenant_id,
          name: member.name,
          policy: policyView(policy),
          eligible: Boolean(eligible),
          models: eligible
            ? (await models(member.tenant_id)).filter(
                (m) => m.ready && policy.model_ids.includes(m.id)
              )
            : []
        });
      }
      const grants = (
        await deps.pool.query(
          `SELECT g.id,p.tenant_id AS "tenantId",g.model_id AS "modelId",g.expires_at AS "expiresAt",
      g.revoked_at IS NOT NULL OR g.expires_at<=now() OR g.epoch<>p.epoch
        OR g.created_at+(p.lifetime_hours*interval '1 hour')<=now() AS inactive
      FROM identity_enterprise_model_consents g JOIN identity_enterprise_access_policies p ON p.id=g.policy_id
      WHERE g.account_id=$1 AND g.client_kind=$2 AND g.client_id=$3 ORDER BY g.created_at DESC`,
          [account.authentication.accountId, target.kind, target.id]
        )
      ).rows;
      return {
        accountId: account.authentication.accountId,
        displayName: account.displayName,
        target,
        enterprises,
        grants,
        devices: (
          await deps.pool.query(
            `SELECT d.id,COALESCE(d.user_agent,'KeeCo 桌面应用') AS name FROM identity_login_devices d
        WHERE d.account_id=$1 AND d.blocked_at IS NULL AND EXISTS(SELECT 1 FROM identity_device_credential_generations g
        WHERE g.device_id=d.id AND g.retired_at IS NULL AND g.issued_via LIKE 'pairing:%' AND (g.expires_at IS NULL OR g.expires_at>now()))`,
            [account.authentication.accountId]
          )
        ).rows
      };
    })
  );
  app.post(
    '/api/v1/account/enterprise-access/consent',
    wrap(async (request) => {
      origin(request);
      const account = await principal(request);
      const body = targetInput
        .extend({
          tenantId: reference,
          modelIds: ids.refine((values) => values.length > 0),
          revision: z.number().int().positive(),
          confirmAccountId: reference
        })
        .parse(request.body);
      if (body.confirmAccountId !== account.authentication.accountId)
        throw new EnterpriseAccessError('account_changed', 409);
      return service.consent({
        proof: account.authentication,
        tenantId: body.tenantId,
        modelIds: body.modelIds,
        revision: body.revision,
        ...(body.deviceId ? { deviceId: body.deviceId } : {}),
        canUseModel: async (db, modelId) =>
          Boolean(
            (
              await db.query(
                `SELECT 1 FROM models m JOIN model_providers p ON p.id=m.provider_id AND p.tenant_id=m.tenant_id
        WHERE m.tenant_id=$1 AND m.id=$2 AND m.owner_user_id IS NULL AND NOT m.deleted AND m.status='enabled' AND p.status='active'`,
                [body.tenantId, modelId]
              )
            ).rowCount
          )
      });
    })
  );
  app.post(
    '/api/v1/account/enterprise-access/:id/revoke',
    wrap(async (request) => {
      origin(request);
      const account = await principal(request);
      const { id } = z.object({ id: z.string().refine(isEntityId) }).parse(request.params);
      return service.revoke(account.authentication, id);
    })
  );
}

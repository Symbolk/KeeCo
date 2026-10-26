import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { isEntityId } from '@keeco/ids';
import {
  newSessionToken,
  type AccountClaimAuthorizer,
  type AccountIdentityStorePort,
  type AccountMergePort,
  type OutboundCredentialPort
} from '@keeco/identity';
import {
  planAccountClaim,
  type AccountClaimExecutor,
  type AccountClaimPlanStore,
  type ClaimPreferencePort,
  type SyncStateStore
} from '@keeco/session';

const entity = z.string().refine(isEntityId);
const inputSchema = z
  .object({
    targetScope: z.string().min(1).max(200),
    materialId: entity,
    token: z.string().min(1).max(512),
    planId: z.string().min(1).optional(),
    confirmAccountId: entity.optional()
  })
  .strict();
const consumedSchema = z
  .object({
    kind: z.enum(['consumed', 'replayed']),
    material: z
      .object({
        materialId: entity,
        accountId: entity,
        tenantId: entity,
        attestation: z.string().min(1),
        issuedAt: z.string().datetime(),
        expiresAt: z.string().datetime()
      })
      .strict()
  })
  .strict();

export interface RemoteAccountClaimDeps {
  credentials: Pick<OutboundCredentialPort, 'outboundCredentialOf'>;
  accounts: AccountIdentityStorePort;
  authorizer: AccountClaimAuthorizer;
  merge: AccountMergePort;
  claims: AccountClaimPlanStore;
  executor: AccountClaimExecutor;
  state: SyncStateStore;
  preferences: ClaimPreferencePort;
  readToken(request: FastifyRequest): string | null;
  actor(request: FastifyRequest): { accountId?: string; userId: string; tenantId: string } | null;
  fetchImpl?: typeof fetch;
  companion?: import('./companion-claim.js').CompanionClaim;
}

/** Desktop orchestration over existing authorities; no browser-held session proofs. */
export function registerRemoteAccountClaimRoutes(
  app: FastifyInstance,
  deps: RemoteAccountClaimDeps
): void {
  app.get('/api/v1/account-claims/capabilities', async () => ({ mode: 'local' }));
  app.post('/api/v1/account-claims/remote', async (request, reply) => {
    const refuse = (status: number, code: string) =>
      reply
        .code(status)
        .send({
          error: {
            code,
            message:
              code === 'companion_claim_conflict'
                ? '两个账号的分身、待办或模型配置存在冲突，认领尚未开始，原数据已保留。'
                : code
          }
        });
    const parsed = inputSchema.safeParse(request.body);
    if (!parsed.success) return refuse(400, 'claim_material_invalid');
    const input = parsed.data;
    const actor = deps.actor(request);
    const localToken = deps.readToken(request);
    const principal = localToken ? await deps.accounts.resolve(localToken) : null;
    if (!actor?.accountId || !principal || principal.authentication.accountId !== actor.accountId) {
      return refuse(401, 'claim_local_proof_invalid');
    }
    const credential = await deps.credentials.outboundCredentialOf(input.targetScope);
    if (!credential || credential.kind !== 'ok') return refuse(409, 'claim_credential_unavailable');
    if (input.targetScope !== `cloud:${credential.targetTenantId}`)
      return refuse(403, 'claim_scope_mismatch');
    const origin = new URL(credential.baseUrl);
    if (
      origin.username ||
      origin.password ||
      origin.search ||
      origin.hash ||
      origin.pathname !== '/' ||
      (origin.protocol !== 'https:' &&
        !(origin.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(origin.hostname)))
    ) {
      return refuse(403, 'claim_origin_invalid');
    }
    let raw: unknown;
    try {
      const response = await (deps.fetchImpl ?? fetch)(
        `${origin.origin}/api/v1/account-claims/materials/${input.materialId}/consume`,
        {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(15_000),
          headers: {
            authorization: `Bearer ${credential.deviceKey}`,
            'content-type': 'application/json'
          },
          body: JSON.stringify({ token: input.token })
        }
      );
      if (!response.ok)
        return refuse(
          response.status === 401 || response.status === 403 ? 403 : 502,
          'claim_remote_refused'
        );
      raw = await response.json();
    } catch {
      return refuse(502, 'claim_remote_unavailable');
    }
    const verified = consumedSchema.safeParse(raw);
    if (!verified.success) return refuse(502, 'claim_remote_protocol_invalid');
    const material = verified.data.material;
    if (
      material.materialId !== input.materialId ||
      material.tenantId !== credential.targetTenantId ||
      Date.parse(material.expiresAt) <= Date.now() ||
      Date.parse(material.issuedAt) > Date.now()
    ) {
      return refuse(403, 'claim_material_invalid');
    }
    const remote = {
      accountId: material.accountId,
      attestedBy: origin.origin,
      attestation: material.materialId
    };
    if (!input.planId) {
      if (actor.accountId === material.accountId)
        return { status: 'already_claimed', accountId: actor.accountId };
      try {
        await deps.companion?.apply(actor.accountId, material.accountId, true);
      } catch {
        return refuse(409, 'companion_claim_conflict');
      }
      const source = { type: 'user' as const, id: actor.userId };
      if (!deps.state.listCursors) return refuse(503, 'claim_enumeration_unavailable');
      const intents = await deps.state.listOpenIntents(actor.tenantId, 10_000, source);
      const cursors = await deps.state.listCursors(actor.tenantId, source, 10_000);
      if (intents.length >= 10_000 || cursors.length >= 10_000)
        return refuse(409, 'claim_enumeration_overflow');
      const planned = planAccountClaim({
        tenantId: actor.tenantId,
        from: { principal: source, accountId: actor.accountId },
        to: { principal: source, accountId: material.accountId },
        provenSameHuman: true,
        checkpoints: cursors.map((c) => ({
          checkpointId: c.checkpointId,
          resourceKind: c.resourceKind,
          resourceId: c.resourceId
        })),
        openIntents: intents,
        fromPreference: await deps.preferences.read(actor.accountId),
        toPreference: await deps.preferences.read(material.accountId),
        createdAt: new Date().toISOString()
      });
      if (planned.status === 'planned') await deps.claims.create(planned.plan);
      return planned;
    }
    const plan = await deps.claims.read(input.planId);
    if (
      !plan ||
      plan.tenantId !== actor.tenantId ||
      plan.from.principal.id !== actor.userId ||
      plan.to.accountId !== material.accountId ||
      input.confirmAccountId !== material.accountId ||
      (actor.accountId !== plan.from.accountId && actor.accountId !== plan.to.accountId)
    ) {
      return refuse(403, 'claim_plan_scope_mismatch');
    }
    try {
      await deps.companion?.apply(plan.from.accountId, material.accountId, true);
    } catch {
      return refuse(409, 'companion_claim_conflict');
    }
    // Revalidate remotely on retry, then resume the same durable plan after a partial merge.
    const prior = await deps.merge.resolveAccountId(plan.from.accountId);
    if (prior?.accountId !== material.accountId) {
      if (actor.accountId !== plan.from.accountId) return refuse(403, 'claim_source_not_caller');
      const remoteToken = `acs_${newSessionToken()}`;
      try {
        await deps.authorizer.importClaimedAccount({
          accountId: material.accountId,
          attestedBy: origin.origin,
          localOwner: { userId: actor.userId, tenantId: actor.tenantId },
          session: { token: remoteToken, expiresAt: material.expiresAt }
        });
        const result = await deps.authorizer.authorizeClaim({
          localToken: localToken!,
          remoteToken,
          remote,
          survivor: 'remote'
        });
        if (result.kind !== 'merged' && result.kind !== 'already_claimed')
          return refuse(403, 'claim_authorization_refused');
      } finally {
        await deps.accounts.logout(remoteToken);
      }
    }
    await deps.companion?.apply(plan.from.accountId, material.accountId);
    return { ...(await deps.executor.execute(plan)), accountId: material.accountId };
  });
}

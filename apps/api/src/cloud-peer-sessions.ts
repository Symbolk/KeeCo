import { sessionApplicationFailureOf } from './session-application-policy.js';
import { keeReadPage } from './kee/read-pages.js';
import { receiveSnapshot, snapshotRefs, readSnapshotPart } from './kee/enterprise-sync.js';
import { collaborateWithKee, enterpriseKeeRecords } from './kee/enterprise.js';
import { registerSessionQuestionRoutes } from './session-members.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { PeerSessionRequestSchema, PeerSessionScopeSchema } from '@keeco/contracts';
import { peerSessionOperation } from '@keeco/connections';
import { effectiveRole, roleAllows } from '@keeco/session';
import {
  PgPeerSessionAuthorization,
  PeerTrustError,
  readResourceIdentity,
  type AccountAuthentication,
  type DeviceResourceAuthentication,
  type ResourceAuthentication,
  type DeviceAuthorizationPort,
  type CloudPeerSessionBinding
} from '@keeco/identity';
import { registerSessionRoutes, type SessionRouteOptions } from './sessions.js';
import { registerSessionEventRoutes, type SessionEventRouteOptions } from './session-events.js';
import { registerRunRoutes, type RunRoutesOptions } from './runs.js';

export const CLOUD_PEER_SESSION_PATHS = [
  '/api/v1/device-resources/sessions',
  '/api/v1/device-resources/session-request'
] as const;

/** Finite cloud transport over the existing device-resource authentication.
 * All business operations invoke the same Session/Event/Run route owners. */
export async function registerCloudPeerSessions(
  app: FastifyInstance,
  deps: {
    pool: Pool;
    devices: DeviceAuthorizationPort;
    sessions: SessionRouteOptions;
    events: SessionEventRouteOptions;
    applicationForPrincipal: (
      proof?: ResourceAuthentication
    ) => import('./session-application-policy.js').SessionApplicationGuard;
    runs: RunRoutesOptions;
    account(request: FastifyRequest): Promise<AccountAuthentication | null>;
  }
) {
  const grants = new PgPeerSessionAuthorization(deps.pool);
  type Invocation = {
    actor: { tenantId: string; userId: string };
    binding: CloudPeerSessionBinding;
    proof: DeviceResourceAuthentication;
  };
  const current = new AsyncLocalStorage<Invocation>();
  const owner = Fastify({ logger: false, bodyLimit: 32768 });
  registerSessionRoutes(owner, {
    ...deps.sessions,
    applicationForRequest: () => deps.applicationForPrincipal(current.getStore()?.proof),
    resolveActor: () => current.getStore()?.actor ?? null,
    requestEvidence: () => ({
      peerAccess: current.getStore()!.binding,
      accountAuthentication: current.getStore()!.proof
    })
  });
  registerSessionEventRoutes(owner, {
    ...deps.events,
    applicationForRequest: () => deps.applicationForPrincipal(current.getStore()?.proof),
    resolveActor: () => current.getStore()?.actor ?? null
  });
  registerRunRoutes(owner, {
    ...deps.runs,
    bindInteractions: !(deps.runs.genui || deps.runs.interactionOwner),
    principalOf: () => {
      const actor = current.getStore()?.actor;
      return actor
        ? {
            tenantId: actor.tenantId,
            workspaceId: deps.sessions.workspaceId,
            subject: { kind: 'user', id: actor.userId },
            source: 'peer-device',
            peerAccess: current.getStore()!.binding,
            accountAuthentication: current.getStore()!.proof,
            delegatedBy: null
          }
        : null;
    }
  });
  if (deps.runs.genui)
    registerSessionQuestionRoutes(owner, {
      genui: deps.runs.genui,
      workspaceId: deps.sessions.workspaceId,
      resolveActor: () => current.getStore()?.actor ?? null
    });
  await owner.ready();
  app.addHook('onClose', async () => {
    await owner.close();
  });

  const actorOf = async (
    proof: ResourceAuthentication,
    sessionId: string,
    actions: z.infer<typeof PeerSessionScopeSchema>['actions']
  ) => {
    if (actions.includes('attachment.submit') || actions.includes('kee.guide'))
      throw new PeerTrustError('peer_operation_unavailable', 501);
    const identity = await readResourceIdentity(deps.pool, { account: proof });
    if (!identity) throw new PeerTrustError('peer_not_authorized');
    const row = (
      await deps.pool.query<{ tenant_id: string }>('SELECT tenant_id FROM sessions WHERE id=$1', [
        sessionId
      ])
    ).rows[0];
    const member = identity.members.find((member) => member.tenant_id === row?.tenant_id);
    if (!member) throw new PeerTrustError('peer_resource_denied');
    const actor = { tenantId: member.tenant_id, userId: member.id };
    const session = await deps.sessions.store.getSession(actor, sessionId);
    const role = effectiveRole(
      await deps.sessions.store.listMemberships(actor, sessionId),
      'human',
      actor.userId
    );
    if (
      !session ||
      session.lifecycle === 'tombstoned' ||
      !role ||
      actions.some(
        (action) =>
          !roleAllows(
            role,
            action === 'read' ||
              action === 'kee.read' ||
              action === 'kee.contribute' ||
              action === 'kee.guide' ||
              action === 'kee.sync'
              ? 'session.read'
              : action === 'approval.respond'
                ? 'interaction.respond'
                : action === 'attachment.submit'
                  ? 'input.submit'
                  : action
          )
      )
    )
      throw new PeerTrustError('peer_resource_denied');
    if (
      actions.includes('input.submit') &&
      deps.sessions.nativeSources &&
      (await deps.sessions.nativeSources.sources(actor, 'session', [sessionId]))[sessionId]
    )
      throw new PeerTrustError('peer_resource_denied');
    return actor;
  };
  const authenticate = async (request: FastifyRequest): Promise<DeviceResourceAuthentication> => {
    const key = /^Bearer ([A-Za-z0-9_-]+)$/.exec(request.headers.authorization ?? '')?.[1];
    const principal = key ? await deps.devices.resolveDevicePrincipal({ deviceKey: key }) : null;
    if (!principal) throw new PeerTrustError('peer_not_authorized', 401);
    return {
      kind: 'device-resource',
      accountId: principal.accountId,
      deviceId: principal.deviceId,
      generation: principal.generation
    };
  };
  const invoke = async (
    proof: DeviceResourceAuthentication,
    request: z.infer<typeof PeerSessionRequestSchema>
  ) => {
    const operation = peerSessionOperation(request);
    if (
      operation === 'attachment.submit' ||
      ((request.body as { attachmentVersionIds?: unknown[] })?.attachmentVersionIds?.length ?? 0) >
        0
    )
      throw new PeerTrustError('peer_operation_unavailable', 501);
    const { grant, binding } = await grants.authorize(proof, request, operation);
    const actor = await actorOf(proof, request.sessionId, [operation]);
    if (operation === 'kee.read' || operation === 'kee.contribute' || operation === 'kee.sync') {
      const result = await deps
        .applicationForPrincipal(proof)
        .withPermissions(
          actor,
          operation === 'kee.contribute' &&
            (request.body as { record?: { operation?: string } })?.record?.operation === 'publish'
            ? ['sessions.read', 'sessions.send']
            : ['sessions.read'],
          () =>
            grants.guard(binding, operation, async (client) => {
              const member = await client.query(
                `SELECT 1 FROM session_memberships m JOIN sessions s ON s.id=m.session_id AND s.tenant_id=m.tenant_id WHERE m.tenant_id=$1 AND m.session_id=$2 AND m.principal_type='human' AND m.principal_id=$3 AND m.status='active' AND s.lifecycle<>'tombstoned' FOR SHARE OF m,s`,
                [actor.tenantId, binding.sessionId, actor.userId]
              );
              if (!member.rowCount) throw new PeerTrustError('peer_resource_denied');
              if (
                operation === 'kee.contribute' &&
                (request.body as { record?: { operation?: string } })?.record?.operation ===
                  'publish' &&
                deps.sessions.nativeSources &&
                (await deps.sessions.nativeSources.sources(actor, 'session', [request.sessionId]))[
                  request.sessionId
                ]
              )
                throw new PeerTrustError('peer_resource_denied');
              if (operation === 'kee.contribute')
                return collaborateWithKee(
                  client,
                  actor,
                  binding,
                  grant.session?.keeIdentity,
                  request.body
                );
              if (operation === 'kee.sync')
                return receiveSnapshot(client, binding, grant.session?.keeIdentity, request.body);
              if (request.path.endsWith('/snapshot'))
                return readSnapshotPart(
                  client,
                  proof.accountId,
                  request.sessionId,
                  actor.userId,
                  request.query.stream!,
                  Number(request.query.revision),
                  Number(request.query.part)
                );
              return keeReadPage(
                {
                  records: await enterpriseKeeRecords(client, actor, request.sessionId),
                  snapshots: await snapshotRefs(
                    client,
                    proof.accountId,
                    request.sessionId,
                    actor.userId
                  ),
                  ...((
                    await client.query(
                      'SELECT identity_card AS identity, subject_id AS "subjectId" FROM kee_enterprise_subjects WHERE account_id=$1',
                      [proof.accountId]
                    )
                  ).rows[0] ?? {})
                },
                request.query
              );
            })
        );
      await grants.authorize(proof, request, operation);
      await actorOf(proof, request.sessionId, [operation]);
      return { status: 200, body: result };
    }
    if (request.path.startsWith('/api/v1/genui/runs/')) {
      const run = await deps.runs.store.getRun(request.path.split('/')[5]!);
      if (
        !run ||
        run.tenantId !== actor.tenantId ||
        run.sessionId !== request.sessionId ||
        run.input.principal?.subject.id !== actor.userId
      )
        throw new PeerTrustError('peer_resource_denied');
    }
    const token = request.path.startsWith('/api/v1/session-submissions/')
      ? request.path.split('/').at(-1)
      : (request.body as { submissionToken?: string } | undefined)?.submissionToken;
    if (token) {
      const draft = await deps.pool.query(
        `SELECT 1 FROM session_drafts WHERE tenant_id=$1 AND actor_id=$2
        AND submission_token=$3 AND peer_binding=$4::jsonb`,
        [actor.tenantId, actor.userId, token, JSON.stringify(binding)]
      );
      if (!draft.rowCount) throw new PeerTrustError('peer_resource_denied');
    }
    if (
      request.path === `/api/v1/sessions/${request.sessionId}/controls` &&
      (request.body as { action?: string })?.action === 'cancel_queued'
    ) {
      const own = await deps.pool.query(
        `SELECT 1 FROM session_inputs WHERE id=$1 AND session_id=$2 AND tenant_id=$3
        AND authority_ceiling->'peerAccess'->>'deviceId'=$4 AND authority_ceiling->'peerAccess'->>'pairingId'=$5
        AND authority_ceiling->'peerAccess'->>'grantId'=$6`,
        [
          (request.body as { inputId: string }).inputId,
          request.sessionId,
          actor.tenantId,
          binding.deviceId,
          binding.pairingId,
          binding.grantId
        ]
      );
      if (!own.rowCount) throw new PeerTrustError('peer_resource_denied');
    }
    const query = { ...request.query };
    if (request.method === 'GET' && !request.path.includes('session-submissions'))
      query.limit = String(Math.min(200, Math.max(1, Number(query.limit) || 100)));
    const response = await grants.guard(binding, operation, () =>
      current.run({ actor, binding, proof }, async () => {
        const response = await owner.inject({
          method: request.method,
          url:
            request.path +
            (Object.keys(query).length ? '?' + new URLSearchParams(query).toString() : ''),
          ...(request.method === 'POST' ? { payload: request.body ?? {} } : {})
        });
        if (request.path === '/api/v1/session-drafts' && response.statusCode === 201) {
          const bound = await deps.pool.query(
            `UPDATE session_drafts SET peer_binding=$4 WHERE tenant_id=$1 AND actor_id=$2
            AND submission_token=$3 AND peer_binding IS NULL AND consumed_at IS NULL`,
            [actor.tenantId, actor.userId, response.json().submissionToken, JSON.stringify(binding)]
          );
          if (bound.rowCount !== 1) throw new PeerTrustError('peer_resource_denied');
        }
        return response;
      })
    );
    const body = response.json();
    // A revoked grant must not return data buffered before revocation.
    try {
      await grants.authorize(proof, request, operation);
    } catch (error) {
      if (request.method === 'POST')
        throw new PeerTrustError('peer_authorization_changed_after_dispatch', 503);
      throw error;
    }
    if (request.path === `/api/v1/sessions/${request.sessionId}` && response.statusCode === 200) {
      if (Array.isArray(body.inputs)) {
        const ownInputs = new Set(
          (
            await deps.pool.query<{ id: string }>(
              `SELECT id FROM session_inputs WHERE session_id=$1 AND tenant_id=$2
          AND authority_ceiling->'peerAccess'->>'deviceId'=$3 AND authority_ceiling->'peerAccess'->>'pairingId'=$4
          AND authority_ceiling->'peerAccess'->>'grantId'=$5`,
              [
                request.sessionId,
                actor.tenantId,
                binding.deviceId,
                binding.pairingId,
                binding.grantId
              ]
            )
          ).rows.map((row) => row.id)
        );
        body.inputs = body.inputs.map((item: { id: string }) => ({
          ...item,
          remoteWithdrawAllowed: ownInputs.has(item.id)
        }));
      }
      body.role =
        grant.session!.actions.includes('input.submit') && ['owner', 'editor'].includes(body.role)
          ? 'editor'
          : 'viewer';
      body.session = {
        ...body.session,
        remoteAccess: { deviceId: request.targetDeviceId, actions: grant.session!.actions }
      };
    }
    if (Buffer.byteLength(JSON.stringify(body)) > 192 * 1024)
      throw new PeerTrustError('peer_response_too_large', 413);
    return { status: response.statusCode, body };
  };
  const guarded =
    (handler: (request: FastifyRequest) => Promise<unknown>) =>
    async (request: FastifyRequest, reply: import('fastify').FastifyReply) => {
      reply.header('cache-control', 'no-store');
      try {
        return await handler(request);
      } catch (error) {
        const application = sessionApplicationFailureOf(error);
        if (application)
          return reply
            .code(application.status)
            .send({ error: { code: application.code, message: application.message } });
        const failure =
          error instanceof PeerTrustError
            ? error
            : new PeerTrustError('peer_service_unavailable', 503);
        return reply
          .code(failure.statusCode)
          .send({ error: { code: failure.code, message: '会话访问不可用' } });
      }
    };
  app.post(
    CLOUD_PEER_SESSION_PATHS[1],
    { bodyLimit: 20000 },
    guarded(async (request) => {
      const parsed = PeerSessionRequestSchema.safeParse(request.body);
      if (!parsed.success) throw new PeerTrustError('peer_request_invalid', 400);
      try {
        return await invoke(await authenticate(request), parsed.data);
      } catch (error) {
        if (error instanceof PeerTrustError && error.code === 'kee_receipt_authority_changed')
          return { status: 409, body: { error: { code: error.code } } };
        throw error;
      }
    })
  );
  app.post(
    CLOUD_PEER_SESSION_PATHS[0],
    { bodyLimit: 1024 },
    guarded(async (request) => {
      const parsed = z
        .strictObject({ targetDeviceId: z.uuidv7(), kee: z.literal(true).optional() })
        .safeParse(request.body);
      if (!parsed.success) throw new PeerTrustError('peer_request_invalid', 400);
      const proof = await authenticate(request);
      const available = await grants.visible(proof, parsed.data.targetDeviceId);
      available.sort(
        (a, b) =>
          Number(b.session!.actions.includes('input.submit')) -
          Number(a.session!.actions.includes('input.submit'))
      );
      const sessions = [],
        seen = new Set<string>();
      for (const grant of available)
        for (const sessionId of grant.session!.sessionIds) {
          if (
            parsed.data.kee
              ? !grant.session!.actions.some(
                  (a) => a === 'kee.read' || a === 'kee.contribute' || a === 'kee.sync'
                )
              : seen.has(sessionId)
          )
            continue;
          try {
            const response = await invoke(proof, {
              version: 1,
              pairingId: grant.pairingId,
              grantId: grant.id,
              targetDeviceId: parsed.data.targetDeviceId,
              sessionId,
              method: 'GET',
              path: `/api/v1/sessions/${sessionId}`,
              query: { limit: '1', pendingOnly: 'true' }
            });
            if (response.status !== 200 || !('session' in response.body)) continue;
            const detail = response.body.session;
            sessions.push({
              id: sessionId,
              title: detail.title,
              lifecycle: detail.lifecycle,
              updatedAt: detail.updatedAt,
              pairingId: grant.pairingId,
              grantId: grant.id,
              actions: grant.session!.actions,
              ...(grant.session?.keeIdentity ? { keeIdentity: grant.session.keeIdentity } : {})
            });
            seen.add(sessionId);
          } catch (error) {
            // Other sessions remain discoverable when this owner is unavailable.
            void error;
          }
        }
      return {
        deviceId: parsed.data.targetDeviceId,
        accountId: proof.accountId,
        sourceDeviceId: proof.deviceId,
        sessions
      };
    })
  );
  const account = async (request: FastifyRequest): Promise<AccountAuthentication> => {
    const proof = await deps.account(request);
    if (!proof || request.headers.origin !== `${request.protocol}://${request.host}`)
      throw new PeerTrustError('peer_local_auth_required', 401);
    return proof;
  };
  app.get(
    '/api/v1/kee/identity',
    guarded(async (request) => {
      const proof = await deps.account(request);
      if (!proof || !(await readResourceIdentity(deps.pool, { account: proof })))
        throw new PeerTrustError('peer_not_authorized', 401);
      const row = (
        await deps.pool.query<{ id: string }>(
          'SELECT subject_id AS id FROM kee_enterprise_subjects WHERE account_id=$1',
          [proof.accountId]
        )
      ).rows[0];
      return { id: row?.id ?? null, kind: 'agent', displayName: 'Kee' };
    })
  );
  app.post(
    '/api/v1/account/kee/snapshot',
    guarded(async (request) => {
      const input = z
        .strictObject({
          sessionId: z.uuidv7(),
          stream: z.uuidv7(),
          revision: z.number().int().positive(),
          part: z.number().int().nonnegative().max(1023)
        })
        .parse(request.body);
      const proof = await account(request),
        actor = await actorOf(proof, input.sessionId, ['read']);
      return deps
        .applicationForPrincipal(proof)
        .withPermissions(actor, ['sessions.read'], async () => {
          const client = await deps.pool.connect();
          try {
            return await readSnapshotPart(
              client,
              proof.accountId,
              input.sessionId,
              actor.userId,
              input.stream,
              input.revision,
              input.part
            );
          } finally {
            client.release();
          }
        });
    })
  );
  app.post(
    '/api/v1/account/kee/home',
    guarded(async (request) => {
      const proof = await account(request);
      const identity = await readResourceIdentity(deps.pool, { account: proof });
      if (!identity) throw new PeerTrustError('peer_not_authorized');
      const client = await deps.pool.connect();
      try {
        const own = (
          await client.query<{ subject_id: string }>(
            'SELECT subject_id FROM kee_enterprise_subjects WHERE account_id=$1',
            [proof.accountId]
          )
        ).rows[0];
        const records: import('@keeco/contracts').KeeCollaborationReceipt[] = [];
        const snapshots: import('@keeco/contracts').KeeSnapshotRef[] = [];
        for (const member of identity.members) {
          const actor = { tenantId: member.tenant_id, userId: member.id };
          const active = await client.query<{ session_id: string }>(
            `SELECT DISTINCT r.session_id FROM kee_collaboration_receipts r
          JOIN kee_collaboration_audience a ON a.receipt_id=r.id JOIN session_memberships m ON m.id=a.membership_id AND m.policy_revision=a.revision
          WHERE r.tenant_id=$1 AND m.principal_id=$2 AND m.principal_type='human' AND m.status='active'
          UNION SELECT DISTINCT k.session_id FROM kee_sync_streams k JOIN session_memberships m ON m.session_id=k.session_id
          WHERE k.account_id=$3 AND m.tenant_id=$1 AND m.principal_type='human' AND m.principal_id=$2 AND m.status='active'`,
            [actor.tenantId, actor.userId, proof.accountId]
          );
          if (!active.rowCount) continue;
          await deps
            .applicationForPrincipal(proof)
            .withPermissions(actor, ['sessions.read'], async () => {
              for (const row of active.rows) {
                records.push(...(await enterpriseKeeRecords(client, actor, row.session_id)));
                snapshots.push(
                  ...(await snapshotRefs(client, proof.accountId, row.session_id, actor.userId))
                );
              }
            });
        }
        records.sort(
          (a, b) =>
            new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime() ||
            b.id.localeCompare(a.id)
        );
        snapshots.sort(
          (a, b) =>
            new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime() ||
            a.stream.localeCompare(b.stream)
        );
        return { subjectId: own?.subject_id ?? null, records, snapshots };
      } finally {
        client.release();
      }
    })
  );
  app.post(
    '/api/v1/account/device-access/session-grant',
    { bodyLimit: 20000 },
    guarded(async (request) => {
      const proof = await account(request);
      const parsed = z
        .strictObject({
          deviceId: z.uuidv7(),
          session: PeerSessionScopeSchema,
          purpose: z.string().min(1).max(120),
          ttlSeconds: z.number().int().min(60).max(86400)
        })
        .safeParse(request.body);
      if (!parsed.success) throw new PeerTrustError('peer_request_invalid', 400);
      return grants.approve(proof, parsed.data, async (ids, actions) => {
        for (const id of ids) await actorOf(proof, id, actions);
      });
    })
  );
  app.post(
    '/api/v1/account/device-access/session-grants',
    { bodyLimit: 1024 },
    guarded(async (request) => {
      const parsed = z.strictObject({ deviceId: z.uuidv7() }).safeParse(request.body);
      if (!parsed.success) throw new PeerTrustError('peer_request_invalid', 400);
      return { grants: await grants.owned(await account(request), parsed.data.deviceId) };
    })
  );
  app.post(
    '/api/v1/account/device-access/revoke-session-grant',
    { bodyLimit: 1024 },
    guarded(async (request) => {
      const parsed = z.strictObject({ grantId: z.uuidv7() }).safeParse(request.body);
      if (!parsed.success) throw new PeerTrustError('peer_request_invalid', 400);
      await grants.revoke(await account(request), parsed.data.grantId);
      return { revoked: true };
    })
  );
}

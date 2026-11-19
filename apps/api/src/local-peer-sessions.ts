import { keeReadPage } from './kee/read-pages.js';
import { z } from 'zod';
import { PeerSessionAttachments } from './peer-session-attachments.js';
import { sessionApplicationFailureOf } from './session-application-policy.js';
import type { DocumentHostAttachments } from './document-attachments.js';
import type { PeerSessionAttachmentOperation } from '@keeco/contracts';
import { registerSessionQuestionRoutes } from './session-members.js';
import { registerRunRoutes, type RunRoutesOptions } from './runs.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import Fastify from 'fastify';
import {
  PeerSessions,
  peerSessionOperation,
  type ConnectedPeerSessions,
  type PeerConnectionsCore,
  type PeerSessionBinding
} from '@keeco/connections';
import { PeerTrustError } from '@keeco/identity';
import {
  effectiveRole,
  roleAllows,
  SqliteSessionPeerAccess,
  SessionEventReader,
  SessionItemProjection,
  SessionPreviewHub,
  type SessionSqliteDatabase,
  type SessionProjectionStore
} from '@keeco/session';
import { registerSessionRoutes, type SessionRouteOptions } from './sessions.js';
import { registerSessionEventRoutes, type SessionEventRouteOptions } from './session-events.js';

/** Private invocation of the original route handlers. No socket, cookies or arbitrary routing. */
export async function localPeerSessions(deps: {
  peer: PeerConnectionsCore;
  kee?: import('./kee/store.js').KeeStore;
  keeIdentity?: (subject: string) => Promise<string>;
  signKeeRead?: import('./kee/signing.js').KeeSigningIdentity['signRead'];
  memory?: import('./session-memory.js').SessionMemoryStore;
  attachments?: DocumentHostAttachments;
  clouds?: ConnectedPeerSessions;
  db: SessionSqliteDatabase;
  routes: SessionRouteOptions;
  runs?: RunRoutesOptions;
  questions?: NonNullable<RunRoutesOptions['genui']>;
  events?: SessionEventRouteOptions;
  actor(): Promise<{ tenantId: string; userId: string; ownerId?: string } | null>;
  authority(
    ownerId: string
  ): Promise<ReturnType<NonNullable<SessionRouteOptions['authorityCeiling']>['factsOf']>>;
}) {
  type Invocation = {
    actor: { tenantId: string; userId: string };
    binding: PeerSessionBinding;
    authority: Awaited<ReturnType<typeof deps.authority>>;
  };
  const current = new AsyncLocalStorage<Invocation>();
  const app = Fastify({ logger: false, bodyLimit: 32768 });
  const drafts = new SqliteSessionPeerAccess(deps.db);
  await drafts.initialize();
  const attachments = deps.attachments
    ? new PeerSessionAttachments(deps.db, deps.attachments, deps.routes.application)
    : undefined;
  await attachments?.initialize();
  const { authorityCeiling: _authorityCeiling, ...routes } = deps.routes;
  registerSessionRoutes(app, {
    ...routes,
    resolveActor: () => current.getStore()?.actor ?? null,
    authorityCeiling: {
      factsOf: () =>
        current.getStore()?.authority ?? {
          ok: false,
          code: 'authority_subject_unknown',
          message: 'authority facts unresolved'
        }
    },
    requestEvidence: () => ({ peerAccess: current.getStore()!.binding })
  });
  registerSessionEventRoutes(app, {
    store: routes.store as typeof routes.store & SessionProjectionStore,
    reader: new SessionEventReader({ store: routes.store }),
    projection: new SessionItemProjection({
      store: routes.store as typeof routes.store & SessionProjectionStore
    }),
    hub: new SessionPreviewHub(),
    ...deps.events,
    resolveActor: () => current.getStore()?.actor ?? null
  });
  if (deps.runs)
    registerRunRoutes(app, {
      ...deps.runs,
      bindInteractions: !(deps.runs.genui || deps.runs.interactionOwner),
      principalOf: () => {
        const owner = current.getStore()?.actor;
        return owner
          ? {
              tenantId: owner.tenantId,
              workspaceId: routes.workspaceId,
              subject: { kind: 'user', id: owner.userId },
              source: 'peer-device',
              peerAccess: current.getStore()!.binding,
              delegatedBy: null
            }
          : null;
      }
    });
  if (deps.questions)
    registerSessionQuestionRoutes(app, {
      genui: deps.questions,
      workspaceId: routes.workspaceId,
      resolveActor: () => current.getStore()?.actor ?? null
    });
  await app.ready();
  const actor = async () => {
    const value = await deps.actor();
    if (!value?.ownerId) throw new PeerTrustError('peer_local_auth_required', 401);
    const configured = await deps.peer.trust.configured();
    if (!configured || configured.device.ownerId !== value.ownerId)
      throw new PeerTrustError('peer_local_auth_required', 401);
    return value;
  };
  const peer = new PeerSessions(
    deps.peer,
    {
      attachmentsAvailable: Boolean(attachments),
      async validate(ids, actions) {
        const owner = await actor();
        if (actions?.includes('kee.contribute') || actions?.includes('kee.sync'))
          throw new PeerTrustError('peer_operation_unavailable', 501);
        if (actions?.includes('input.submit') && routes.nativeSources) {
          const native = await routes.nativeSources.sources(owner, 'session', ids);
          if (ids.some((id) => native[id])) throw new PeerTrustError('peer_resource_denied');
        }
        for (const id of ids) {
          const session = await routes.store.getSession(owner, id);
          const members = await routes.store.listMemberships(owner, id);
          const role = effectiveRole(members, 'human', owner.userId);
          if (
            !session ||
            session.lifecycle === 'tombstoned' ||
            !role ||
            !roleAllows(role, 'session.read') ||
            actions?.some(
              (action) =>
                !roleAllows(
                  role,
                  action === 'read' ||
                    action === 'kee.read' ||
                    action === 'kee.contribute' ||
                    action === 'kee.sync'
                    ? 'session.read'
                    : action === 'approval.respond'
                      ? 'interaction.respond'
                      : action === 'attachment.submit' || action === 'kee.guide'
                        ? 'input.submit'
                        : action
                )
            )
          )
            throw new PeerTrustError('peer_resource_denied');
        }
      },
      async request(request, binding) {
        return drafts.guard(binding, peerSessionOperation(request), async () => {
          const owner = await actor();
          const operation = peerSessionOperation(request);
          if (operation === 'kee.read' || operation === 'kee.guide') {
            if (!deps.kee || !owner.ownerId || !routes.application)
              throw new PeerTrustError('peer_operation_unavailable', 503);
            const kee = deps.kee,
              actor = { ...owner, ownerId: owner.ownerId };
            if (await kee.homeSource(actor.ownerId))
              throw new PeerTrustError('kee_source_changed', 409);
            return routes.application.withPermissions(
              actor,
              operation === 'kee.read' ? ['sessions.read'] : ['sessions.read', 'sessions.send'],
              async () => {
                if (operation === 'kee.read') {
                  if (request.path !== '/api/v1/sessions/' + binding.sessionId + '/kee')
                    throw new PeerTrustError('peer_operation_unavailable', 501);
                  const data = await kee.sharedSession(actor, binding.sessionId);
                  const memory = await deps.memory?.read(actor, binding.sessionId);
                  const document = keeReadPage(
                    {
                      ...data,
                      identity: await deps.keeIdentity?.(data.subjectId),
                      memory: memory ?? null
                    },
                    request.query
                  );
                  if (request.query.digest) return { status: 200, body: document };
                  const challenge = request.query.challenge;
                  if (!challenge || !deps.signKeeRead)
                    throw new PeerTrustError('kee_identity_proof_required', 400);
                  const proof = await deps.signKeeRead(
                    data.subjectId,
                    challenge,
                    request,
                    document
                  );
                  return { status: 200, body: { ...document, proof } };
                }
                const card = await deps.keeIdentity?.(await kee.identity(actor));
                if (!card || (request.body as { identity?: unknown })?.identity !== card)
                  throw new PeerTrustError('kee_identity_mismatch');
                const input = z
                  .discriminatedUnion('action', [
                    z.strictObject({
                      identity: z.literal(card),
                      action: z.literal('attention'),
                      eventId: z.uuidv7(),
                      expectedRevision: z
                        .union([z.uuidv7(), z.templateLiteral(['stopped:', z.uuidv7()])])
                        .nullable(),
                      guidance: z.string().trim().min(1).max(300).nullable(),
                      mode: z.enum(['self', 'represent-owner'])
                    }),
                    z.strictObject({
                      identity: z.literal(card),
                      action: z.literal('memory'),
                      expectedRevision: z.number().int().positive(),
                      text: z.string().max(8000)
                    })
                  ])
                  .parse(request.body);
                if (input.action === 'memory') {
                  const result = await deps.memory?.write(actor, binding.sessionId, input, binding);
                  return result
                    ? { status: 200, body: result }
                    : { status: 409, body: { error: { message: '记忆版本或权限已变化。' } } };
                }
                const event = (await kee.list(actor, binding.sessionId, true)).find(
                  (e) => e.id === input.eventId && e.decisionSource
                );
                if (!event) throw new PeerTrustError('peer_resource_denied');
                const changed = await kee.setAttention(
                  actor,
                  event.id,
                  input.expectedRevision,
                  input.guidance,
                  input.mode,
                  binding
                );
                return changed
                  ? { status: 200, body: { saved: true } }
                  : { status: 409, body: { error: { message: '关注条件或会话权限已变化。' } } };
              }
            );
          }
          if (request.method === 'POST')
            await deps.db.query(
              `INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
        VALUES(?,?,'host',?,'peer.session.request','session',?,?,?)`,
              [
                owner.tenantId,
                owner.userId,
                binding.deviceId,
                binding.sessionId,
                JSON.stringify({
                  source: 'peer-device',
                  binding,
                  path: request.path,
                  phase: 'authorized'
                }),
                new Date().toISOString()
              ]
            );
          if (
            request.path === `/api/v1/sessions/${request.sessionId}/controls` &&
            (request.body as { action?: string })?.action === 'cancel_queued'
          ) {
            const inputId = (request.body as { inputId: string }).inputId;
            const row = (
              await deps.db.query(
                `SELECT 1 FROM session_inputs WHERE id=? AND session_id=? AND tenant_id=?
          AND json_extract(authority_ceiling,'$.peerAccess.deviceId')=?
          AND json_extract(authority_ceiling,'$.peerAccess.pairingId')=?
          AND json_extract(authority_ceiling,'$.peerAccess.grantId')=?`,
                [
                  inputId,
                  request.sessionId,
                  owner.tenantId,
                  binding.deviceId,
                  binding.pairingId,
                  binding.grantId
                ]
              )
            ).rows[0];
            if (!row) throw new PeerTrustError('peer_resource_denied');
          }
          const attachmentBase = `/api/v1/sessions/${request.sessionId}/attachments/`;
          if (request.path.startsWith(attachmentBase)) {
            if (!attachments) throw new PeerTrustError('peer_operation_unavailable', 501);
            try {
              return {
                status: 200,
                body: await attachments.request(
                  owner,
                  binding,
                  request.path.slice(attachmentBase.length) as PeerSessionAttachmentOperation,
                  request.body
                )
              };
            } catch (error) {
              const denied = sessionApplicationFailureOf(error);
              if (!denied) throw error;
              return {
                status: denied.status,
                body: { error: { code: denied.code, message: denied.message } }
              };
            }
          }
          if (request.method === 'POST' && request.path === '/api/v1/session-inputs') {
            const ids =
              (request.body as { attachmentVersionIds?: string[] })?.attachmentVersionIds ?? [];
            if (ids.length) {
              if (!attachments) throw new PeerTrustError('peer_operation_unavailable', 501);
              await attachments.permits(owner, binding, ids);
            }
          }
          if (request.path.startsWith('/api/v1/genui/runs/')) {
            const runId = request.path.split('/')[5]!;
            const run = await deps.runs?.store.getRun(runId);
            if (
              !run ||
              run.tenantId !== owner.tenantId ||
              run.sessionId !== request.sessionId ||
              run.input.principal?.subject.id !== owner.userId
            )
              throw new PeerTrustError('peer_resource_denied');
          }
          const body = request.body as { submissionToken?: string } | undefined;
          const token = request.path.startsWith('/api/v1/session-submissions/')
            ? request.path.split('/').at(-1)
            : body?.submissionToken;
          if (token && !(await drafts.permitsDraft(owner.tenantId, owner.userId, token, binding)))
            throw new PeerTrustError('peer_resource_denied');
          if (
            request.method === 'POST' &&
            request.path === '/api/v1/session-inputs' &&
            routes.nativeSources &&
            (await routes.nativeSources.sources(owner, 'session', [request.sessionId]))[
              request.sessionId
            ]
          )
            throw new PeerTrustError('peer_resource_denied');
          const query = { ...request.query };
          if (request.method === 'GET' && !request.path.includes('session-submissions'))
            query.limit = String(Math.min(200, Math.max(1, Number(query.limit) || 100)));
          const authority = await deps.authority(owner.ownerId!);
          if (!authority.ok) throw new PeerTrustError('peer_not_authorized');
          const response = await current.run(
            { actor: owner, binding, authority },
            async () =>
              await app.inject({
                method: request.method,
                url:
                  request.path +
                  (Object.keys(query).length ? '?' + new URLSearchParams(query).toString() : ''),
                ...(request.method === 'POST' ? { payload: request.body ?? {} } : {})
              })
          );
          const result = response.json();
          if (
            request.method === 'GET' &&
            request.path === `/api/v1/sessions/${request.sessionId}` &&
            Array.isArray(result.inputs)
          ) {
            const ownInputs = new Set(
              (
                await deps.db.query(
                  `SELECT id FROM session_inputs WHERE session_id=? AND tenant_id=?
          AND json_extract(authority_ceiling,'$.peerAccess.deviceId')=?
          AND json_extract(authority_ceiling,'$.peerAccess.pairingId')=?
          AND json_extract(authority_ceiling,'$.peerAccess.grantId')=?`,
                  [
                    request.sessionId,
                    owner.tenantId,
                    binding.deviceId,
                    binding.pairingId,
                    binding.grantId
                  ]
                )
              ).rows.map((row) => String(row.id))
            );
            result.inputs = result.inputs.map((input: { id: string }) => ({
              ...input,
              remoteWithdrawAllowed: ownInputs.has(input.id)
            }));
          }
          if (request.path === '/api/v1/session-drafts' && response.statusCode === 201)
            await drafts.bindDraft(owner.tenantId, owner.userId, result.submissionToken, binding);
          return { status: response.statusCode, body: result };
        });
      }
    },
    deps.clouds
  );
  const detach = deps.peer.attachSessions(peer);
  return async () => {
    detach();
    await attachments?.close();
    await app.close();
  };
}

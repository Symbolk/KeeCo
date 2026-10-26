import { registerSessionQuestionRoutes } from './session-members.js';
import { registerRunRoutes, type RunRoutesOptions } from './runs.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import Fastify from 'fastify';
import { PeerSessions, type ConnectedPeerSessions, type PeerConnectionsCore, type PeerSessionBinding } from '@keeco/connections';
import { PeerTrustError } from '@keeco/identity';
import { effectiveRole, roleAllows, SqliteSessionPeerAccess, SessionEventReader, SessionItemProjection, SessionPreviewHub, type SessionSqliteDatabase, type SessionProjectionStore } from '@keeco/session';
import { registerSessionRoutes, type SessionRouteOptions } from './sessions.js';
import { registerSessionEventRoutes, type SessionEventRouteOptions } from './session-events.js';

/** Private invocation of the original route handlers. No socket, cookies or arbitrary routing. */
export async function localPeerSessions(deps: {
  peer: PeerConnectionsCore;
  clouds?: ConnectedPeerSessions;
  db: SessionSqliteDatabase;
  routes: SessionRouteOptions;
  runs?: RunRoutesOptions;
  questions?: NonNullable<RunRoutesOptions['genui']>;
  events?: SessionEventRouteOptions;
  actor(): Promise<{ tenantId: string; userId: string; accountId?: string } | null>;
  authority(accountId: string): Promise<ReturnType<NonNullable<SessionRouteOptions['authorityCeiling']>['factsOf']>>;
}) {
  type Invocation = { actor: { tenantId: string; userId: string }; binding: PeerSessionBinding; authority: Awaited<ReturnType<typeof deps.authority>> };
  const current = new AsyncLocalStorage<Invocation>();
  const app = Fastify({ logger: false, bodyLimit: 32768 });
  const drafts = new SqliteSessionPeerAccess(deps.db);
  await drafts.initialize();
  const { authorityCeiling: _authorityCeiling, ...routes } = deps.routes;
  registerSessionRoutes(app, {
    ...routes,
    resolveActor: () => current.getStore()?.actor ?? null,
    authorityCeiling: { factsOf: () => current.getStore()?.authority ?? { ok: false, code: 'authority_subject_unknown', message: 'authority facts unresolved' } },
    requestEvidence: () => ({ peerAccess: current.getStore()!.binding })
  });
  registerSessionEventRoutes(app, {
    store: routes.store as typeof routes.store & SessionProjectionStore,
    reader: new SessionEventReader({ store: routes.store }),
    projection: new SessionItemProjection({ store: routes.store as typeof routes.store & SessionProjectionStore }),
    hub: new SessionPreviewHub(),
    ...deps.events,
    resolveActor: () => current.getStore()?.actor ?? null
  });
  if (deps.runs) registerRunRoutes(app, { ...deps.runs, bindInteractions: !deps.runs.genui, principalOf: () => {
    const owner = current.getStore()?.actor;
    return owner ? { tenantId: owner.tenantId, workspaceId: routes.workspaceId, subject: { kind: 'user', id: owner.userId }, source: 'automation', delegatedBy: null } : null;
  } });
  if (deps.questions) registerSessionQuestionRoutes(app, { genui: deps.questions, workspaceId: routes.workspaceId, resolveActor: () => current.getStore()?.actor ?? null });
  await app.ready();
  const actor = async () => {
    const value = await deps.actor();
    if (!value?.accountId) throw new PeerTrustError('peer_local_auth_required', 401);
    const configured = await deps.peer.trust.configured();
    if (!configured || configured.device.accountId !== value.accountId) throw new PeerTrustError('peer_local_auth_required', 401);
    return value;
  };
  const peer = new PeerSessions(deps.peer, {
    async validate(ids, actions) {
      const owner = await actor();
      if (actions?.includes('input.submit') && routes.nativeSources) {
        const native = await routes.nativeSources.sources(owner, 'session', ids);
        if (ids.some(id => native[id])) throw new PeerTrustError('peer_resource_denied');
      }
      for (const id of ids) {
        const session = await routes.store.getSession(owner, id);
        const members = await routes.store.listMemberships(owner, id);
        const role = effectiveRole(members, 'human', owner.userId);
        if (!session || session.lifecycle === 'tombstoned' || !role || !roleAllows(role, 'session.read') || actions?.some(action => !roleAllows(role, action === 'read' ? 'session.read' : action === 'approval.respond' ? 'interaction.respond' : action))) throw new PeerTrustError('peer_resource_denied');
      }
    },
    async request(request, binding) {
      const owner = await actor();
      if (request.path.startsWith('/api/v1/genui/runs/')) {
        const runId = request.path.split('/')[5]!;
        const run = await deps.runs?.store.getRun(runId);
        if (!run || run.tenantId !== owner.tenantId || run.sessionId !== request.sessionId || run.input.principal?.subject.id !== owner.userId) throw new PeerTrustError('peer_resource_denied');
      }
      const body = request.body as { submissionToken?: string } | undefined;
      const token = request.path.startsWith('/api/v1/session-submissions/') ? request.path.split('/').at(-1) : body?.submissionToken;
      if (token && !(await drafts.permitsDraft(owner.tenantId, owner.userId, token, binding))) throw new PeerTrustError('peer_resource_denied');
      if (request.method === 'POST' && request.path === '/api/v1/session-inputs' && routes.nativeSources && (await routes.nativeSources.sources(owner, 'session', [request.sessionId]))[request.sessionId]) throw new PeerTrustError('peer_resource_denied');
      const query = { ...request.query };
      if (request.method === 'GET' && !request.path.includes('session-submissions')) query.limit = String(Math.min(20, Math.max(1, Number(query.limit) || 20)));
      const authority = await deps.authority(owner.accountId!);
      if (!authority.ok) throw new PeerTrustError('peer_not_authorized');
      const response = await current.run({ actor: owner, binding, authority }, async () => await app.inject({
        method: request.method,
        url: request.path + (Object.keys(query).length ? '?' + new URLSearchParams(query).toString() : ''),
        ...(request.method === 'POST' ? { payload: request.body ?? {} } : {})
      }));
      const result = response.json();
      if (request.path === '/api/v1/session-drafts' && response.statusCode === 201)
        await drafts.bindDraft(owner.tenantId, owner.userId, result.submissionToken, binding);
      return { status: response.statusCode, body: result };
    }
  }, deps.clouds);
  const detach = deps.peer.attachSessions(peer);
  return async () => { detach(); await app.close(); };
}

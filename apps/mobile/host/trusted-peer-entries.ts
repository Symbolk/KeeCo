import { mobilePeerCommandSchema } from '@keeco/contracts/mobile-peer';
import { peerErrorMessage, PeerSessionBindingSchema } from '@keeco/contracts';
import {
  ConnectedPeerSessions,
  PeerConnectionsCore,
  PeerSessions,
  peerSessionOperation
} from '@keeco/connections/portable';
import { verifyConnectionInstance } from '@keeco/execution-plane/portable';
import {
  PeerTrustError,
  SqlitePeerTrustStore,
  SqliteAuthorityCeilingSource
} from '@keeco/identity/portable';
import { effectiveRole, roleAllows, SqliteSessionPeerAccess } from '@keeco/session/portable';
import {
  MobileSecretsOutboundSealer,
  type TrustedAadSecretsFacility
} from './trusted-account-connection-entries.js';
import { buildTrustedChatEntries, type TrustedChatServices } from './trusted-chat-entries.js';
import { mobilePeerPlatform } from './peer-platform.js';
import { mobileDiscovery } from './mobile-discovery.js';
import { MobileRelayTransport } from './mobile-relay.js';
import type { MobileSqliteDriver } from './sqlite-driver.js';
import type { TrustedLocalOwnerView } from './trusted-entries.js';
import type { TrustedEntryHandler } from './trusted-engine-core.js';
import type { TrustedFacilities } from '../src/trusted-abi.js';
import { forwardTrustedPeerApproval } from './trusted-peer-approval.js';

/** Same plugin core and original session services, composed inside the native trusted realm. */
export async function openTrustedPeers(deps: {
  db: MobileSqliteDriver;
  facilities: TrustedFacilities & { peer: NonNullable<TrustedFacilities['peer']> };
  secrets: TrustedAadSecretsFacility;
  chat: TrustedChatServices;
  resolve(): Promise<TrustedLocalOwnerView | null>;
  token(): string | null;
  workspaceId: string;
  connections?: Pick<
    import('./trusted-account-connection-entries.js').TrustedAccountConnectionServices,
    'links' | 'credentials'
  >;
  /** WSS facility; without it no relay transport is attached (LAN + discovery only). */
  sockets?: import('../src/trusted-socket.js').TrustedSocketFacility;
}) {
  const trust = await SqlitePeerTrustStore.open(
    deps.db,
    new MobileSecretsOutboundSealer(deps.secrets),
    () => new Date(deps.facilities.clock.now()),
    deps.facilities.crypto
  );
  const drafts = new SqliteSessionPeerAccess(deps.db);
  const identity = await SqliteAuthorityCeilingSource.open(deps.db);
  await drafts.initialize();
  const transport = mobilePeerPlatform(deps.facilities.peer);
  // Scan-only mDNS via the same trusted facility; enables both the
  // discovery-scan command and the core's automatic endpoint rediscovery.
  const discovery = mobileDiscovery(transport);
  const peer = new PeerConnectionsCore(
    transport.platform,
    trust,
    transport.network,
    undefined,
    discovery
  );
  // WSS control alone cannot carry peer TLS. Advertise remote connections only
  // when the native host can also request and accept TLS over relay channels.
  let relay: MobileRelayTransport | undefined;
  if (deps.sockets && deps.connections && transport.relayAvailable()) {
    relay = new MobileRelayTransport({
      peer: {
        trust,
        resolveInvitationCode: (token, code, connectionId) =>
          peer.resolveInvitationCode(token, code, connectionId),
        sync: (token, pairingId) => peer.sync(token, pairingId)
      },
      sockets: deps.sockets,
      links: deps.connections.links,
      credentials: deps.connections.credentials,
      resolve: async () => {
        const account = await deps.resolve();
        return account ? { ownerId: account.ownerId, scope: account.scope } : null;
      }
    });
    peer.attachTransport(relay);
  }
  const owner = async () => {
    const account = await deps.resolve();
    const local = await trust.configured();
    if (
      !account?.scope ||
      account.scope.status !== 'active' ||
      local?.device.ownerId !== account.ownerId
    )
      throw new PeerTrustError('peer_local_auth_required', 401);
    return account as TrustedLocalOwnerView & {
      scope: NonNullable<TrustedLocalOwnerView['scope']>;
    };
  };
  const sessions = new PeerSessions(
    peer,
    {
      async validate(ids, actions) {
        if (
          actions?.includes('attachment.submit') ||
          actions?.includes('kee.read') ||
          actions?.includes('kee.contribute') ||
          actions?.includes('kee.guide') ||
          actions?.includes('kee.sync')
        )
          throw new PeerTrustError('peer_operation_unavailable', 501);
        const account = await owner();
        for (const id of ids) {
          const scope = { tenantId: account.scope.tenantId };
          const session = await deps.chat.stores.sessions.getSession(scope, id);
          const memberships = await deps.chat.stores.sessions.listMemberships(scope, id);
          const role = effectiveRole(memberships, 'human', account.scope.userId);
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
        }
      },
      async request(request, binding) {
        const account = await owner();
        if (request.method === 'POST')
          await deps.db.transaction([
            SqliteSessionPeerAccess.commitGuard(binding, peerSessionOperation(request)),
            {
              sql: `INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
            VALUES(?,?,'host',?,'peer.session.request','session',?,?,?)`,
              params: [
                account.scope.tenantId,
                account.scope.userId,
                binding.deviceId,
                binding.sessionId,
                JSON.stringify({
                  source: 'peer-device',
                  binding,
                  path: request.path,
                  phase: 'authorized'
                }),
                new Date(deps.facilities.clock.now()).toISOString()
              ]
            }
          ]);
        if (request.path.startsWith('/api/v1/genui/runs/')) {
          return forwardTrustedPeerApproval(
            request,
            account.scope,
            (id) => deps.chat.stores.runs.getRun(id),
            deps.chat.peerControlEntries(binding).get('run.approval.decide')
          );
        }
        const handlers = buildTrustedChatEntries(
          () => deps.chat,
          deps.resolve,
          deps.workspaceId,
          async () => {
            const result = await identity.ceiling({
              subject: { kind: 'local-owner', ownerId: account.ownerId },
              workspaceId: deps.workspaceId
            });
            if (!result.ok) throw new PeerTrustError('peer_not_authorized');
            return { ...result.facts, peerAccess: binding };
          }
        );
        const body = request.body as { submissionToken?: string } | undefined;
        const token = request.path.startsWith('/api/v1/session-submissions/')
          ? request.path.split('/').at(-1)
          : body?.submissionToken;
        if (
          token &&
          !(await drafts.permitsDraft(account.scope.tenantId, account.scope.userId, token, binding))
        )
          throw new PeerTrustError('peer_resource_denied');
        let entry: string;
        let payload: unknown;
        let status = 200;
        const query = request.query;
        const number = (key: string) =>
          query[key] === undefined ? {} : { [key]: Number(query[key]) };
        const base = `/api/v1/sessions/${request.sessionId}`;
        if (request.path === base) {
          entry = 'session.detail';
          payload = {
            sessionId: request.sessionId,
            limit: Math.min(200, Math.max(1, Number(query.limit) || 100)),
            ...number('afterInputSeq'),
            pendingOnly: query.pendingOnly === 'true'
          };
        } else if (request.path === `${base}/items`) {
          entry = 'session.items';
          payload = {
            sessionId: request.sessionId,
            limit: Math.min(200, Math.max(1, Number(query.limit) || 100)),
            ...number('after'),
            ...number('before')
          };
        } else if (request.path === `${base}/events`) {
          entry = 'session.events.poll';
          payload = {
            sessionId: request.sessionId,
            limit: Math.min(200, Math.max(1, Number(query.limit) || 100)),
            ...number('previewSeq'),
            ...(query.cursor ? { cursor: query.cursor } : {}),
            ...(query.from ? { from: query.from } : {})
          };
        } else if (request.path === '/api/v1/session-drafts') {
          entry = 'session.draft.create';
          payload = null;
          status = 201;
        } else if (request.path === '/api/v1/session-inputs') {
          entry = 'session.input.submit';
          payload = request.body;
          status = 202;
        } else if (request.path.startsWith('/api/v1/session-submissions/')) {
          entry = 'session.submission.status';
          payload = { token };
        } else if (request.path === `${base}/controls`) {
          entry = 'session.control';
          payload = { ...(request.body as object), sessionId: request.sessionId };
        } else throw new PeerTrustError('peer_operation_unavailable', 501);
        const result = (await handlers.get(entry)!(payload)) as Record<string, unknown>;
        if (result.ok === false)
          return {
            status: Number(result.status) || 403,
            body: { error: { code: result.code, message: result.message } }
          };
        if (entry === 'session.detail' && Array.isArray(result.inputs)) {
          const ownInputs = new Set(
            (
              await deps.db.query(
                `SELECT id FROM session_inputs WHERE session_id=? AND tenant_id=?
            AND json_extract(authority_ceiling,'$.peerAccess.deviceId')=?
            AND json_extract(authority_ceiling,'$.peerAccess.pairingId')=?
            AND json_extract(authority_ceiling,'$.peerAccess.grantId')=?`,
                [
                  request.sessionId,
                  account.scope.tenantId,
                  binding.deviceId,
                  binding.pairingId,
                  binding.grantId
                ]
              )
            ).rows.map((row) => String(row.id))
          );
          result.inputs = result.inputs.map((item: { id: string }) => ({
            ...item,
            remoteWithdrawAllowed: ownInputs.has(item.id)
          }));
        }
        if (entry === 'session.draft.create')
          await drafts.bindDraft(
            account.scope.tenantId,
            account.scope.userId,
            String(result.submissionToken),
            binding
          );
        if (entry === 'session.input.submit')
          return {
            status: result.disposition === 'scheduled' ? 202 : 200,
            body: {
              status: 'accepted',
              commandReceiptId: result.inputId,
              sessionId: result.sessionId,
              inputId: result.inputId,
              inputSeq: result.inputSeq,
              disposition: result.disposition,
              eventCursor: result.cursor
            }
          };
        if (entry === 'session.submission.status' && result.status === 'not_found')
          return {
            status: 404,
            body: { error: { code: 'submission_not_found', message: '该提交凭据不存在。' } }
          };
        if (entry === 'session.events.poll')
          return {
            status,
            body: {
              events: result.events,
              cursor: result.cursor,
              resyncRequired: result.resyncRequired,
              policyRevision: result.policyRevision,
              previews: result.previews,
              nextPreviewSeq: result.nextPreviewSeq,
              previewPending: result.previewPending,
              previewsTruncated: result.previewsTruncated
            }
          };
        return { status, body: result };
      }
    },
    deps.connections
      ? new ConnectedPeerSessions({
          ...deps.connections,
          verifyInstance: (connection) => verifyConnectionInstance(connection)
        })
      : undefined
  );
  peer.attachSessions(sessions);
  const unbind = deps.chat.stores.runs.bindPeerSessionAuthorization(async (evidence) => {
    const parsed = PeerSessionBindingSchema.safeParse(evidence);
    return parsed.success && peer.authorization.permitsSession(parsed.data);
  });
  try {
    await peer.restore();
  } catch (error) {
    unbind();
    transport.close();
    throw error;
  }
  const command: TrustedEntryHandler = async (payload) => {
    const parsed = mobilePeerCommandSchema.safeParse(payload);
    if (!parsed.success)
      return { ok: false, status: 400, code: 'peer_request_invalid', message: '设备请求无效' };
    const token = deps.token();
    if (!token)
      return {
        ok: false,
        status: 401,
        code: 'peer_local_auth_required',
        message: '请重新打开本机应用'
      };
    try {
      await trust.session(token);
      if (parsed.data.action === 'interfaces') return { addresses: transport.network.addresses() };
      if (parsed.data.action === 'discovery-scan') {
        try {
          return await discovery.scan(parsed.data.input);
        } catch (error) {
          // Native discovery failures surface as typed refusals, never throws.
          const code =
            error instanceof PeerTrustError
              ? error.code
              : error instanceof Error && error.message.startsWith('discovery_')
                ? error.message
                : 'discovery_network_failed';
          return {
            ok: false,
            status: 503,
            code,
            message: '附近设备发现不可用'
          };
        }
      }
      if (parsed.data.action === 'sync-resources') {
        const account = await deps.resolve();
        if (!account?.scope) throw new PeerTrustError('peer_local_auth_required', 401);
        const page = await deps.chat.stores.sessions.listSessions(
          { tenantId: account.scope.tenantId, workspaceId: deps.workspaceId },
          account.scope.userId,
          { limit: 50, ...(parsed.data.input.cursor ? { cursor: parsed.data.input.cursor } : {}) }
        );
        return {
          resources: page.sessions.map((s) => ({ id: s.id, name: s.title })),
          hasMore: !!page.nextCursor,
          nextCursor: page.nextCursor
        };
      }
      if (parsed.data.action === 'status') {
        const status = (await peer.command(
          token,
          'status',
          {}
        )) as import('@keeco/contracts').PeerConnectionsStatus;
        return {
          ...status,
          // This transport can maintain existing relay channels. Its native
          // owner currently only issues and accepts fresh invitations over LAN.
          remoteAvailable: false,
          grantActions: ['device.status.read', 'session.access'],
          sessionGrantActions: ['read', 'input.submit', 'control.stop', 'approval.respond']
        } satisfies import('@keeco/contracts').PeerConnectionsStatus;
      }
      return await peer.command(token, parsed.data.action, parsed.data.input);
    } catch (error) {
      return {
        ok: false,
        status: error instanceof PeerTrustError ? error.statusCode : 503,
        code: error instanceof PeerTrustError ? error.code : 'peer_service_unavailable',
        message: peerErrorMessage(
          error instanceof PeerTrustError ? error.code : 'peer_service_unavailable'
        )
      };
    }
  };
  return {
    command,
    releaseAuthorization: unbind,
    async close(options?: { preserveAuthorization?: boolean }) {
      try {
        await relay?.close();
        await peer.close();
      } finally {
        if (!options?.preserveAuthorization) unbind();
        transport.close();
      }
    }
  };
}

import { z } from 'zod';
import { PeerCredentialSchema, PeerGrantViewSchema, PeerSessionRequestSchema, PeerSessionResponseSchema } from '@keeco/contracts';
import { PeerTrustError, type PeerCertificate, type PeerGrant, type PeerPair } from '@keeco/identity/portable';
import type { PeerConnectionsCore, PeerSessionPort } from './peer-connections-core.js';
import type { ConnectedPeerSessions } from './connected-peer-sessions.js';

export type PeerSessionRequest = z.infer<typeof PeerSessionRequestSchema>;
export type PeerSessionBinding = { pairingId: string; grantId: string; revision: number; deviceId: string; sessionId: string };
export interface PeerSessionOwner {
  validate(sessionIds: string[], actions?: NonNullable<PeerGrant['session']>['actions']): Promise<void>;
  request(request: PeerSessionRequest, binding: PeerSessionBinding): Promise<{ status: number; body: unknown }>;
}

/** An explicit operation allowlist; this is never an arbitrary HTTP tunnel. */
export function peerSessionOperation(request: PeerSessionRequest): NonNullable<PeerGrant['session']>['actions'][number] {
  const base = `/api/v1/sessions/${request.sessionId}`;
  const { method, path, query, body } = request;
  if (Object.keys(query).some(key => !['cursor', 'limit', 'after', 'before', 'afterInputSeq', 'pendingOnly', 'from'].includes(key)))
    throw new PeerTrustError('peer_request_invalid', 400);
  if (method === 'GET' && [base, `${base}/items`, `${base}/events`, `${base}/fork-origin`].includes(path)) return 'read';
  if (method === 'GET' && /^\/api\/v1\/session-submissions\/[A-Za-z0-9_-]{8,200}$/.test(path)) return 'input.submit';
  if (method === 'POST' && path === '/api/v1/session-drafts') {
    if (body && (typeof body !== 'object' || Object.keys(body).length)) throw new PeerTrustError('peer_request_invalid', 400);
    return 'input.submit';
  }
  if (method === 'POST' && path === '/api/v1/session-inputs') {
    const input = z.strictObject({
      submissionToken: z.string().min(8).max(200), sessionId: z.literal(request.sessionId),
      kind: z.enum(['advance', 'queue', 'steer', 'context']), text: z.string().trim().min(1).max(16000),
      expectedControlRevision: z.number().int().nonnegative().optional(),
      targetRunId: z.uuidv7().optional(),
      attachmentVersionIds: z.array(z.never()).max(0).optional()
    }).safeParse(body);
    if (!input.success) throw new PeerTrustError('peer_request_invalid', 400);
    return 'input.submit';
  }
  const questions = `/api/v1/genui/sessions/${request.sessionId}/questions`;
  if (method === 'POST' && path === `${questions}/answers`) {
    if (!z.strictObject({ answers: z.array(z.strictObject({ questionId: z.string().min(1).max(300), answer: z.string().trim().min(1).max(20000) })).min(1).max(50) }).safeParse(body).success)
      throw new PeerTrustError('peer_request_invalid', 400);
    return 'input.submit';
  }
  if (method === 'POST' && path.startsWith(`${questions}/`) && path.endsWith('/answers')) {
    const id = path.slice(questions.length + 1, -'/answers'.length);
    if (!id || id.length > 900 || id.includes('/') || !z.strictObject({ answer: z.unknown(), followUp: z.boolean().optional() }).safeParse(body).success)
      throw new PeerTrustError('peer_request_invalid', 400);
    return 'input.submit';
  }
  if (method === 'POST' && path === `${base}/controls`) {
    if (!z.strictObject({ controlToken: z.string().min(8).max(200), action: z.literal('stop'), expectedControlRevision: z.number().int().nonnegative().optional(), scope: z.enum(['session','run']).optional() }).safeParse(body).success)
      throw new PeerTrustError('peer_request_invalid', 400);
    return 'control.stop';
  }
  if (method === 'POST' && /^\/api\/v1\/genui\/runs\/[a-f0-9-]{36}\/permissions\/[a-f0-9-]{36}$/.test(path)) {
    if (!z.strictObject({ requestDigest: z.string().min(1).max(200), decision: z.enum(['approved', 'rejected']) }).safeParse(body).success)
      throw new PeerTrustError('peer_request_invalid', 400);
    return 'approval.respond';
  }
  throw new PeerTrustError('peer_resource_denied');
}

/** Connection adapter over the original Session owner; no conversation or execution state. */
export class PeerSessions implements PeerSessionPort {
  private readonly credentials = new Map<string, Promise<z.infer<typeof PeerCredentialSchema>>>();
  private async credential(pair: PeerPair, grantId: string) {
    const key = `${pair.id}:${grantId}`;
    const cached = this.credentials.get(key);
    if (cached) {
      const value = await cached;
      if (Date.parse(value.expiresAt) > Date.parse(await this.peer.trust.time()) + 10000) return value;
      this.credentials.delete(key);
    }
    if (this.credentials.size >= 100) this.credentials.clear();
    const pending = this.peer.call(pair, '/v1/credentials', { version: 1, pairingId: pair.id, grantId }).then(value => PeerCredentialSchema.parse(value));
    this.credentials.set(key, pending);
    try { return await pending; } catch (error) { if (this.credentials.get(key) === pending) this.credentials.delete(key); throw error; }
  }
  constructor(private readonly peer: PeerConnectionsCore, private readonly owner: PeerSessionOwner,
    private readonly clouds?: ConnectedPeerSessions) {}
  async validateScope(token: string, scope: NonNullable<PeerGrant['session']>) {
    await this.peer.trust.session(token);
    await this.owner.validate(scope.sessionIds, scope.actions);
  }
  async remote(deviceId: string, certificate: PeerCertificate, path: string, body: unknown, token: string | null) {
    if (!token) throw new PeerTrustError('peer_use_credential_required', 401);
    if (path !== '/v1/sessions/request') throw new PeerTrustError('peer_operation_unavailable', 404);
    const parsed = PeerSessionRequestSchema.safeParse(body);
    if (!parsed.success) throw new PeerTrustError('peer_request_invalid', 400);
    const request = parsed.data;
    if (request.targetDeviceId !== deviceId) throw new PeerTrustError('peer_resource_denied');
    const operation = peerSessionOperation(request);
    const check = async () => {
      const grant = await this.peer.authorization.authorize(deviceId, certificate, token, deviceId, 'session.access');
      if (grant.id !== request.grantId || grant.pairingId !== request.pairingId || !grant.session?.sessionIds.includes(request.sessionId) || !grant.session.actions.includes(operation))
        throw new PeerTrustError('peer_resource_denied');
      return grant;
    };
    const grant = await check();
    await this.owner.validate([request.sessionId], [operation]);
    const result = await this.owner.request(request, { pairingId: grant.pairingId, grantId: grant.id, revision: grant.revision, deviceId: certificate.deviceId, sessionId: request.sessionId });
    await check();
    if (request.method === 'GET' && request.path === `/api/v1/sessions/${request.sessionId}` && result.status === 200 && result.body && typeof result.body === 'object') {
      const detail = result.body as { role: string; session: Record<string, unknown> };
      detail.role = grant.session!.actions.includes('input.submit') && ['owner', 'editor'].includes(detail.role) ? 'editor' : 'viewer';
      const label = (await this.peer.trust.configured())?.device.label;
      detail.session = { ...detail.session, remoteAccess: { deviceId, label, actions: grant.session!.actions } };
    }
    return result;
  }
  async local(token: string, action: string, input: unknown) {
    const { accountId } = await this.peer.trust.session(token);
    if (action === 'sessions-list') {
      if (!z.strictObject({}).safeParse(input).success) throw new PeerTrustError('peer_request_invalid', 400);
      const pairs = (await this.peer.trust.pairs(token)).filter(pair => pair.state === 'paired');
      const groups = [];
      // Bounded sequential discovery avoids saturating every transport when opening navigation.
      for (const pair of pairs.slice(0, 100)) {
        const group: { deviceId: string; pairingId: string; label: string; state: string; sessions: unknown[] } = { deviceId: pair.peerDeviceId, pairingId: pair.id, label: pair.label, state: 'available', sessions: [] };
        try {
          const grants = z.array(PeerGrantViewSchema).max(100).parse(await this.peer.call(pair, '/v1/grants', { version: 1, pairingId: pair.id, action: 'session.access' }));
          const seen = new Set<string>();
          // Use one real grant, never synthesize a union of independent permissions.
          grants.sort((a, b) => Number(b.session?.actions.includes('input.submit')) - Number(a.session?.actions.includes('input.submit')) || (b.session?.actions.length ?? 0) - (a.session?.actions.length ?? 0));
          for (const grant of grants) {
            if (!grant.session) continue;
            const credential = await this.credential(pair, grant.id);
            for (const sessionId of grant.session.sessionIds) {
              if (seen.has(sessionId)) continue;
              const response = PeerSessionResponseSchema.parse(await this.peer.call(pair, '/v1/sessions/request', { version: 1, pairingId: pair.id, grantId: grant.id, targetDeviceId: pair.peerDeviceId, sessionId, method: 'GET', path: `/api/v1/sessions/${sessionId}`, query: { limit: '1', pendingOnly: 'true' } }, credential.token));
              if (response.status !== 200) continue;
              const detail = response.body as { session?: { id: string; title: string; lifecycle: string; updatedAt: string } };
              if (!detail.session || detail.session.id !== sessionId) throw new PeerTrustError('peer_response_invalid', 502);
              seen.add(sessionId);
              group.sessions.push({ id: sessionId, title: detail.session.title, lifecycle: detail.session.lifecycle, updatedAt: detail.session.updatedAt, grantId: grant.id, actions: grant.session.actions });
            }
          }
        } catch { group.state = 'unavailable'; group.sessions = []; }
        groups.push(group);
      }
      for (const cloud of await this.clouds?.list(accountId) ?? []) {
        const same = groups.find(group => group.deviceId === cloud.deviceId);
        if (!same) groups.push(cloud);
        else if (cloud.state === 'available') {
          const ids = new Set(same.sessions.map(session => (session as { id: string }).id));
          same.sessions.push(...cloud.sessions.filter(session => !ids.has(session.id)));
          same.state = 'available';
        }
      }
      return { groups };
    }
    const parsed = PeerSessionRequestSchema.safeParse(input);
    if (!parsed.success) throw new PeerTrustError('peer_request_invalid', 400);
    const request = parsed.data;
    peerSessionOperation(request);
    const connected = await this.clouds?.request(accountId, request);
    if (connected) return connected;
    const pair = await this.peer.trust.owned(token, request.pairingId);
    if (pair.peerDeviceId !== request.targetDeviceId) throw new PeerTrustError('peer_resource_denied');
    if (pair.state !== 'paired') throw new PeerTrustError('peer_not_authorized');
    const credential = await this.credential(pair, request.grantId);
    if (credential.action !== 'session.access' || credential.resourceId !== pair.peerDeviceId) throw new PeerTrustError('peer_resource_denied');
    return PeerSessionResponseSchema.parse(await this.peer.call(pair, '/v1/sessions/request', request, credential.token));
  }
}

import {
  localBrowserOrigin,
  type LocalHostProofPurpose
} from '@keeco/contracts/local-browser-access';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { SqliteLocalOwnerStore } from '@keeco/identity';
import { readSessionToken } from './session-auth.js';

const loopback = (address: string) =>
  ['127.0.0.1', '::1', '[::1]'].includes(address.replace(/^::ffff:/, ''));

/** Only the embedding host or the process that spawned the backend can issue a proof. */
export class LocalBootstrapProofs {
  private readonly pending = new Map<string, { expires: number; purpose: LocalHostProofPurpose }>();

  issue(purpose: LocalHostProofPurpose = 'desktop-session'): string {
    const now = Date.now();
    for (const [proof, { expires }] of this.pending) {
      if (expires <= now) this.pending.delete(proof);
    }
    if (this.pending.size >= 64) throw new Error('local_bootstrap_busy');
    const proof = randomBytes(32).toString('base64url');
    this.pending.set(proof, { expires: now + 15_000, purpose });
    return proof;
  }

  consume(proof: string, purpose: LocalHostProofPurpose = 'desktop-session'): boolean {
    const entry = this.pending.get(proof);
    this.pending.delete(proof);
    return entry?.purpose === purpose && entry.expires > Date.now();
  }
}

/** Exact host/origin admission is separate from session authentication. */
export function registerLocalHostAuth(
  app: FastifyInstance,
  options: {
    host: string;
    origin: string;
    additionalOrigins?: readonly string[];
    callbackOrigins?: readonly { origin: string; path: string }[];
    bootstrapProofs?: Pick<LocalBootstrapProofs, 'consume'>;
    owners: SqliteLocalOwnerStore;
    cookie: { name: string; secure: boolean };
  }
) {
  const origin = new URL(options.origin);
  if (!loopback(options.host) || !loopback(origin.hostname))
    throw new Error('local-host requires a loopback listener and origin');
  const origins = [origin, ...(options.additionalOrigins ?? []).map((value) => new URL(value))];
  for (const item of origins) {
    if (
      (!loopback(item.hostname) && item.hostname !== 'localhost') ||
      !['http:', 'https:'].includes(item.protocol) ||
      item.pathname !== '/' ||
      item.search ||
      item.hash ||
      item.username ||
      item.password
    )
      throw new Error('Local origin aliases must be explicit loopback origins');
  }
  // Only the reserved hostname for this exact listener is also admissible.
  if (options.bootstrapProofs) origins.push(new URL(localBrowserOrigin(options.origin)));
  const callbacks = (options.callbackOrigins ?? []).map((item) => ({
    ...item,
    url: new URL(item.origin)
  }));
  for (const item of callbacks) {
    if (
      item.url.hostname !== 'localhost' ||
      item.url.protocol !== origin.protocol ||
      item.url.port !== origin.port ||
      item.url.origin !== item.origin ||
      !/^\/integrations\/meeting-agenda\/outlook\/callback$/.test(item.path)
    )
      throw new Error('Invalid native OAuth callback alias');
  }
  const requestOrigin = (request: FastifyRequest) =>
    origins.find((candidate) => candidate.host === request.headers.host) ??
    (request.method === 'GET'
      ? callbacks.find(
          (item) =>
            item.url.host === request.headers.host && request.url.split('?')[0] === item.path
        )?.url
      : undefined);
  const localRequest = (request: FastifyRequest) => {
    const forwarded = request.headers['x-forwarded-for'];
    return (
      loopback(request.socket.remoteAddress ?? '') &&
      requestOrigin(request) !== undefined &&
      !request.headers.forwarded &&
      (!forwarded ||
        (typeof forwarded === 'string' &&
          forwarded.split(',').every((ip) => loopback(ip.trim())))) &&
      (!request.headers.origin || request.headers.origin === requestOrigin(request)?.origin)
    );
  };
  app.addHook('onRequest', async (request, reply) => {
    if (!localRequest(request))
      return reply.code(403).send({ error: { code: 'local_origin_required' } });
  });
  app.get('/api/public/v1/auth-mode', async () => ({ mode: 'local-host' }));
  // One-release transport alias. Both paths create owner sessions, never accounts.
  for (const path of ['/api/v1/auth/local-host', '/api/v1/auth/local-default']) {
    app.post(path, async (request, reply) => {
      reply.header('cache-control', 'no-store');
      if (
        !localRequest(request) ||
        request.headers.origin !== requestOrigin(request)?.origin ||
        request.headers['x-keeco-local-bootstrap'] !== '1'
      )
        return reply.code(403).send({ error: { code: 'local_origin_required' } });
      // Spend the proof synchronously, before session/storage awaits. All aliases
      // share this pool. A live session may read its owner without minting a cookie.
      const proof = request.headers['x-keeco-local-proof'];
      const proven = typeof proof === 'string' && options.bootstrapProofs?.consume(proof);
      const existing = readSessionToken(request.headers.cookie, options.cookie.name);
      if (existing) {
        const active = await options.owners.resolve(existing);
        if (active) return options.owners.view(active.owner);
        if (!(await options.owners.canResume(existing)))
          return reply.code(401).send({
            error: { code: 'local_session_unavailable', message: '本机访问会话不可用。' }
          });
      }
      if (!proven)
        return reply.code(403).send({
          error: { code: 'local_bootstrap_proof_required', message: '请从 KeeCo 桌面客户端打开。' }
        });
      const result = await options.owners.bootstrap({
        ip: request.ip,
        userAgent: request.headers['user-agent'] ?? null
      });
      const maxAge = Math.max(
        0,
        Math.floor((Date.parse(result.session.expiresAt) - Date.now()) / 1000)
      );
      reply.header(
        'set-cookie',
        `${options.cookie.name}=${result.token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${options.cookie.secure ? '; Secure' : ''}`
      );
      return options.owners.view(result.owner);
    });
  }
}

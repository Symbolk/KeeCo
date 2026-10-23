import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AccountIdentityError, type AccountIdentityService } from '@keeco/identity';
import { readSessionToken } from './session-auth.js';
import { loginDeviceMetadata } from './login-devices.js';

/**
 * The account surface local-default auth actually consumes. The full
 * AccountIdentityService satisfies this structurally; the personal-local entry
 * passes a facade over A02's AccountIdentityStorePort (interfaces.md §7) —
 * same calls, no team-space machinery on a single-user host.
 */
export interface LocalDefaultAccountFacade {
  localDefault(metadata: {
    ip: string | null;
    userAgent: string | null;
    deviceKey?: string | undefined;
  }): Promise<{ login: import('@keeco/identity').AccountLogin; tenantId: string }>;
  resolve(token: string): Promise<import('@keeco/identity').AccountPrincipal | null>;
  canResumeClaimedDefault?(token: string): Promise<boolean>;
  canResumeLocalDefault?(token: string): Promise<boolean>;
}

const loopback = (address: string) =>
  ['127.0.0.1', '::1', '[::1]'].includes(address.replace(/^::ffff:/, ''));

/** Public runtime entrypoints cannot use the identity-free test composition. */
export function assertRuntimeIdentityStorage(database: unknown): void {
  if (!database)
    throw new Error(
      'Persistent identity storage is required; configure PostgreSQL before starting KeeCo'
    );
}

/** No login UI, but the request still enters through a constrained local
 * boundary and obtains an ordinary random HttpOnly account session. */
export function registerLocalDefaultAuth(
  app: FastifyInstance,
  options: {
    mode: 'managed' | 'local-default';
    host: string;
    origin: string;
    additionalOrigins?: readonly string[];
    /** Exact public OAuth callbacks only, not alternate UI/API origins. */
    callbackOrigins?: readonly { origin: string; path: string }[];
    accounts: AccountIdentityService | LocalDefaultAccountFacade | null;
    cookie: { name: string; secure: boolean };
  }
) {
  const enabled = options.mode === 'local-default';
  const origin = new URL(options.origin);
  if (
    enabled &&
    (!options.accounts ||
      !loopback(options.host) ||
      !loopback(origin.hostname) ||
      !['http:', 'https:'].includes(origin.protocol) ||
      origin.pathname !== '/' ||
      origin.search ||
      origin.hash ||
      origin.username ||
      origin.password)
  )
    throw new Error(
      'local-default requires persistent identity and a loopback-only origin/listener'
    );

  const origins = [origin, ...(options.additionalOrigins ?? []).map((value) => new URL(value))];
  for (const alias of enabled ? origins : []) {
    if (
      (!loopback(alias.hostname) && alias.hostname !== 'localhost') ||
      !['http:', 'https:'].includes(alias.protocol) ||
      alias.pathname !== '/' ||
      alias.search ||
      alias.hash ||
      alias.username ||
      alias.password
    )
      throw new Error('Local origin aliases must be explicit loopback origins');
  }
  const callbacks = (options.callbackOrigins ?? []).map((item) => ({ ...item, url: new URL(item.origin) }));
  for (const item of callbacks) {
    if (item.url.hostname !== 'localhost' || item.url.protocol !== origin.protocol ||
        item.url.port !== origin.port || item.url.origin !== item.origin ||
        !/^\/integrations\/meeting-agenda\/outlook\/callback$/.test(item.path))
      throw new Error('Invalid native OAuth callback alias');
  }
  const requestOrigin = (request: FastifyRequest) =>
    origins.find((candidate) => candidate.host === request.headers.host) ??
    (request.method === 'GET' ? callbacks.find((item) =>
      item.url.host === request.headers.host && request.url.split('?')[0] === item.path
    )?.url : undefined);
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
  if (enabled)
    app.addHook('onRequest', async (request, reply) => {
      if (!localRequest(request))
        return reply.code(403).send({
          error: {
            code: 'local_origin_required',
            message: 'This instance only accepts its configured local origin.'
          }
        });
    });

  app.get('/api/public/v1/auth-mode', async () => ({ mode: options.mode }));
  app.post('/api/v1/auth/local-default', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    if (!enabled || !options.accounts)
      return reply.code(404).send({ error: { code: 'local_default_disabled' } });
    if (
      !localRequest(request) ||
      request.headers.origin !== requestOrigin(request)?.origin ||
      request.headers['x-keeco-local-bootstrap'] !== '1'
    )
      return reply.code(403).send({ error: { code: 'local_origin_required' } });
    // A stale/foreign/expired session must not silently change identity.
    const existing = readSessionToken(request.headers.cookie, options.cookie.name);
    if (existing) {
      const account = await options.accounts.resolve(existing);
      if (account) return { accountId: account.authentication.accountId };
      const recovery = options.accounts as LocalDefaultAccountFacade;
      const canResume = recovery.canResumeLocalDefault ?? recovery.canResumeClaimedDefault;
      if (!(await canResume?.call(recovery, existing)))
        return reply.code(401).send({ error: { code: 'account_unavailable' } });
    }
    let result;
    try {
      result = await options.accounts.localDefault(loginDeviceMetadata(request));
    } catch (error) {
      if (error instanceof AccountIdentityError)
        return reply.code(error.statusCode).send({ error: { code: error.code } });
      throw error;
    }
    const maxAge = Math.max(
      0,
      Math.floor((Date.parse(result.login.principal.session.expiresAt) - Date.now()) / 1000)
    );
    reply.header(
      'set-cookie',
      `${options.cookie.name}=${result.login.token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${options.cookie.secure ? '; Secure' : ''}`
    );
    return { accountId: result.login.principal.authentication.accountId };
  });
}

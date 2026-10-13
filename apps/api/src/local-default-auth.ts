import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AccountIdentityError, type AccountIdentityService } from '@keeco/identity';
import { readSessionToken } from './session-auth.js';
import { loginDeviceMetadata } from './login-devices.js';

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
    accounts: AccountIdentityService | null;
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

  const localRequest = (request: FastifyRequest) => {
    const forwarded = request.headers['x-forwarded-for'];
    return (
      loopback(request.socket.remoteAddress ?? '') &&
      request.headers.host === origin.host &&
      !request.headers.forwarded &&
      (!forwarded ||
        (typeof forwarded === 'string' &&
          forwarded.split(',').every((ip) => loopback(ip.trim())))) &&
      (!request.headers.origin || request.headers.origin === origin.origin)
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
      request.headers.origin !== origin.origin ||
      request.headers['x-keeco-local-bootstrap'] !== '1'
    )
      return reply.code(403).send({ error: { code: 'local_origin_required' } });
    // A stale/foreign/expired session must not silently change identity.
    const existing = readSessionToken(request.headers.cookie, options.cookie.name);
    if (existing) {
      const account = await options.accounts.resolve(existing);
      if (!account) return reply.code(401).send({ error: { code: 'account_unavailable' } });
      return { accountId: account.authentication.accountId };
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

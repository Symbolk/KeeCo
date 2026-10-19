import { AsyncLocalStorage } from 'node:async_hooks';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ManagementSessionError,
  type ManagementSessionService,
  type ManagementScope,
  type AccountIdentityService,
  type IdentityService,
  type OperationProfile
} from '@keeco/identity';
import { readSessionToken } from './session-auth.js';

export const managementRequestContext = new AsyncLocalStorage<{ scope: ManagementScope | null }>();
export const cloudOperationProfile = (): OperationProfile =>
  managementRequestContext.getStore()?.scope ? 'web' : 'use-only';

/** Explicit control-plane families, including semantic reads carried by POST.
 * Personal authoring is resource-scoped and still uses its domain owner check.
 * Permission-backed operations also enforce cloudOperationProfile. */
export function managementOperation(path: string): boolean {
  if (/^\/api\/(?:center\/)?v1\/(?:auth|me)(?:\/|$)/.test(path)) return false;
  return (
    path.startsWith('/api/center/v1/') ||
    path.startsWith('/prometheus/') ||
    /^\/api\/v1\/interactions\/(?:ops|enterprise-attach-endpoints|enterprise-devices|computer-use)(?:\/|$)/.test(
      path
    ) ||
    /^\/api\/v1\/(?:identity|users|teams|org|quota|billing|websearch|gateway|gateway-keys|audit|login-events|usage|ops|observability|monitor|sandboxes|settings|capability-permission-policies|agent-center|model-specs|model-hub|protocol-specs|a2a-peers)(?:\/|$)/.test(
      path
    )
  );
}

function sameOrigin(request: FastifyRequest): boolean {
  const origin = request.headers.origin;
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(`${request.protocol}://${request.host}`).origin;
  } catch {
    return false;
  }
}

/** No endpoint accepts a caller's role or productSurface as authentication. */
export function registerManagementCredentials(
  app: FastifyInstance,
  options: {
    accounts: AccountIdentityService;
    identity: IdentityService;
    service: ManagementSessionService;
    cookie: { name: string; secure: boolean };
  }
) {
  const { accounts, identity, service, cookie } = options;
  const managementCookie = `${cookie.name}_management`;
  const principal = async (request: FastifyRequest) => {
    const token = readSessionToken(request.headers.cookie, cookie.name);
    return token ? accounts.resolve(token) : null;
  };
  app.addHook('onRequest', (request, reply, done) => {
    const context: { scope: ManagementScope | null } = { scope: null };
    managementRequestContext.run(context, () => {
      void (async () => {
        const path = request.url.split('?')[0]!;
        // A header is a credential selector, never evidence of authority.
        if (
          request.headers['x-keeco-credential-audience'] === 'management' &&
          (managementOperation(path) ||
            /^\/api\/v1\/(?:agents\/runtime-package-draft|workflows\/authorization-mode|mcp\/(?:approvals|input-requests)|imports\/ecosystem)(?:\/|$)/.test(
              path
            ) ||
            /^\/api\/v1\/(?:tags|knowledge|model-providers|model-grants|model-routes|models|skills|skill|skill-imports|standard-plugins|plugin-packages|plugin-market|service-accounts)(?:\/|$)/.test(
              path
            )) &&
          !/(?:\/available|\/invoke|\/call|\/execute|\/runs|\/hub)(?:\/|$)/.test(path) &&
          new URL(request.url, 'http://request.local').searchParams.get('scope') !== 'own'
        ) {
          const account = await principal(request);
          const token = readSessionToken(request.headers.cookie, managementCookie);
          const verified = account && token ? await service.resolve(token, account) : null;
          context.scope = verified;
          if (!verified || !token) {
            await reply.code(403).send({
              error: {
                code: 'management_session_required',
                message: '当前管理授权已到期，请重新进入管理。'
              }
            });
            return;
          }
          // These snapshots span the host, so a tenant manager is insufficient.
          const hostMonitoring =
            path.startsWith('/prometheus/') || path.startsWith('/api/v1/monitor/');
          if (
            hostMonitoring &&
            (verified.tenantId !== '' || !(await service.permits(verified, 'platform.audit.view')))
          ) {
            await reply
              .code(403)
              .send({ error: { code: 'management_denied', message: '需要平台监控授权。' } });
            return;
          }
          // Bound long HTTP/SSE responses too. Ordinary responses clear these
          // timers on finish; detached work loses the ambient management ceiling.
          const expiry = setTimeout(
            () => reply.raw.destroy(),
            Math.max(0, Date.parse(verified.expiresAt) - Date.now())
          );
          expiry.unref();
          let checking = false;
          let finished = false;
          const recheck = setInterval(() => {
            if (checking) return;
            checking = true;
            void (async () => {
              const current = await principal(request);
              const live = current ? await service.resolve(token, current) : null;
              const permitted =
                live && (!hostMonitoring || (await service.permits(live, 'platform.audit.view')));
              if (!finished && !permitted) reply.raw.destroy();
            })()
              .catch(() => {
                if (!finished) reply.raw.destroy();
              })
              .finally(() => {
                checking = false;
              });
          }, 5000);
          recheck.unref();
          const clear = () => {
            finished = true;
            clearTimeout(expiry);
            clearInterval(recheck);
            context.scope = null;
          };
          reply.raw.once('finish', clear);
          reply.raw.once('close', clear);
        }
        if (managementOperation(path) && !context.scope) {
          // Preserve authentication-before-authorization for anonymous requests.
          const account = await principal(request);
          await reply.code(account ? 403 : 401).send({
            error: {
              code: account ? 'management_session_required' : 'E100002',
              message: '管理操作需要独立凭据。'
            }
          });
          return;
        }
        done();
      })().catch(done);
    });
  });
  app.addHook('preHandler', async (request, reply) => {
    const scope = managementRequestContext.getStore()?.scope;
    if (!scope || !request.sessionPrincipal) return;
    const user = await identity.userById(scope.userId);
    if (!user || user.status !== 'active' || user.tenantId !== scope.tenantId)
      return reply
        .code(403)
        .send({ error: { code: 'management_denied', message: '管理授权已失效。' } });
    const target = (request.query as { tenantId?: unknown }).tenantId;
    if (scope.tenantId && target !== undefined && target !== scope.tenantId)
      return reply
        .code(403)
        .send({ error: { code: 'management_scope_mismatch', message: '管理范围不匹配。' } });
    request.sessionPrincipal = { ...request.sessionPrincipal, user };
  });

  const endpoint = '/api/v1/auth/management-session';
  app.get(endpoint, async (request, reply) => {
    const account = await principal(request);
    if (!account)
      return reply.code(401).send({ code: 'E100002', error: 'Authentication required' });
    const token = readSessionToken(request.headers.cookie, managementCookie);
    return {
      scopes: await service.scopes(account),
      active: token ? await service.resolve(token, account) : null
    };
  });
  app.post(endpoint, async (request, reply) => {
    if (!sameOrigin(request))
      return reply.code(403).send({ code: 'origin_denied', error: 'Origin required' });
    const account = await principal(request);
    if (!account)
      return reply.code(401).send({ code: 'E100002', error: 'Authentication required' });
    const body = request.body as { tenantId?: unknown; password?: unknown } | null;
    if (
      !body ||
      typeof body.tenantId !== 'string' ||
      (body.password !== undefined &&
        (typeof body.password !== 'string' || body.password.length > 256))
    )
      return reply
        .code(400)
        .send({ code: 'invalid_management_request', error: '请选择有效的管理范围。' });
    try {
      const issued = await service.issue(
        account,
        body.tenantId,
        typeof body.password === 'string' ? body.password : undefined
      );
      const old = readSessionToken(request.headers.cookie, managementCookie);
      if (old) await service.revoke(old, account);
      reply.header(
        'set-cookie',
        `${managementCookie}=${issued.token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=900${cookie.secure ? '; Secure' : ''}`
      );
      return { active: issued.scope, expiresAt: issued.expiresAt };
    } catch (error) {
      if (error instanceof ManagementSessionError)
        return reply.code(error.statusCode).send({ code: error.code, error: '管理验证未通过。' });
      throw error;
    }
  });
  app.delete(endpoint, async (request, reply) => {
    if (!sameOrigin(request))
      return reply.code(403).send({ code: 'origin_denied', error: 'Origin required' });
    const account = await principal(request);
    const token = readSessionToken(request.headers.cookie, managementCookie);
    if (account && token) await service.revoke(token, account);
    reply.header(
      'set-cookie',
      `${managementCookie}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${cookie.secure ? '; Secure' : ''}`
    );
    return {};
  });
}

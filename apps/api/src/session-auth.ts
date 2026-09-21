import type { IncomingMessage } from 'node:http';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { IDENTITY_ERRORS, type IdentityService } from '@keeco/identity';

export type SessionPrincipal = NonNullable<Awaited<ReturnType<IdentityService['resolveSession']>>>;

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the auth onRequest hook on guarded routes; null elsewhere. */
    sessionPrincipal: SessionPrincipal | null;
  }
}

declare module 'node:http' {
  interface IncomingMessage {
    /** Set by the upgrade arbiter after a verified WebSocket session. */
    sessionPrincipal?: SessionPrincipal;
    /** Raw session token of the verified upgrade; enables connection-lifetime
     *  revalidation (revocation/expiry/disable) without re-parsing cookies. */
    sessionToken?: string;
  }
}

/** Extract the session cookie value from a raw Cookie header. */
export function readSessionToken(
  cookieHeader: string | string[] | undefined,
  cookieName: string
): string | null {
  const header = Array.isArray(cookieHeader) ? cookieHeader.join(';') : cookieHeader;
  if (!header) return null;
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === cookieName) return rest.join('=') || null;
  }
  return null;
}

export interface SessionGuard {
  /**
   * Resolve the session for a guarded HTTP route. On failure the 401 envelope
   * is already sent (business routes use the platform envelope, not the auth
   * routes' legacy flat shape) and the result is null.
   */
  require(request: FastifyRequest, reply: FastifyReply): Promise<SessionPrincipal | null>;
  /**
   * Upgrade-time check for the legacy WebSocket endpoints: a valid session
   * cookie, plus — when the client sends an Origin header (browsers always do
   * for WebSockets) — that Origin must match the Host header, because this
   * gateway serves the UI and the API from the same origin. Origin-less
   * clients (CLI/tools) are cookie-only. The raw token rides along so the
   * WebSocket layer can re-resolve the session for the lifetime of the
   * connection (logout, password change, expiry, account disable).
   */
  verifyUpgrade(
    request: IncomingMessage
  ): Promise<{ principal: SessionPrincipal; sessionToken: string } | { status: 401 | 403 }>;
}

/**
 * Session enforcement for business surfaces. Constructed only when identity
 * is active; without a database the foundation stays in its documented
 * trusted-local profile and callers skip enforcement entirely.
 */
export function createSessionGuard(options: {
  identity: IdentityService;
  cookieName: string;
}): SessionGuard {
  const { identity, cookieName } = options;
  return {
    async require(request, reply) {
      const token = readSessionToken(request.headers.cookie, cookieName);
      const principal = token ? await identity.resolveSession(token) : null;
      if (!principal) {
        await reply.code(401).send({
          error: {
            code: IDENTITY_ERRORS.invalidCredentials,
            message: 'Authentication required',
            requestId: request.id
          }
        });
        return null;
      }
      return principal;
    },
    async verifyUpgrade(request) {
      const token = readSessionToken(request.headers.cookie, cookieName);
      const principal = token ? await identity.resolveSession(token) : null;
      if (!principal || !token) return { status: 401 };
      const origin = request.headers.origin;
      if (origin !== undefined) {
        let originHost: string | null;
        try {
          originHost = new URL(origin).host;
        } catch {
          originHost = null;
        }
        if (!originHost || originHost !== request.headers.host) return { status: 403 };
      }
      return { principal, sessionToken: token };
    }
  };
}

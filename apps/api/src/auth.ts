import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { MonitorService } from '@keeco/monitor';
import {
  changePasswordRequestSchema,
  loginRequestSchema,
  type MeResponse,
  type PublicLoginConfig
} from '@keeco/contracts';
import { IDENTITY_ERRORS, type IdentityService, type UserRecord } from '@keeco/identity';
import { readSessionToken } from './session-auth.js';

export interface AuthRouteOptions {
  /** Null when no database is configured: identity stays unavailable. */
  identity: IdentityService | null;
  cookie: { name: string; secure: boolean };
  hostname: string;
  monitor: MonitorService;
}

/**
 * Legacy frontend session-cookie auth contract (docs/migration/api-inventory.md).
 * Error bodies keep the legacy flat shape {error, code?, loginAttempt?} — NOT
 * the platform envelope — because the old client's error parser reads it.
 * OAuth channels, email OTP and forgot-password are intentionally absent: the
 * login-config advertises them as disabled and the client hides those flows.
 */
export function registerAuthRoutes(app: FastifyInstance, options: AuthRouteOptions) {
  const { identity, cookie, monitor } = options;

  function readToken(request: FastifyRequest): string | null {
    return readSessionToken(request.headers.cookie, cookie.name);
  }

  function setSessionCookie(reply: FastifyReply, token: string, maxAgeSeconds: number) {
    const flags = [
      `${cookie.name}=${token}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Strict',
      `Max-Age=${maxAgeSeconds}`,
      ...(cookie.secure ? ['Secure'] : [])
    ];
    reply.header('set-cookie', flags.join('; '));
  }

  function clearSessionCookie(reply: FastifyReply) {
    reply.header(
      'set-cookie',
      `${cookie.name}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${cookie.secure ? '; Secure' : ''}`
    );
  }

  function flatError(
    reply: FastifyReply,
    status: number,
    code: string,
    message: string,
    attempt?: { remaining: number; maximum: number; retryAfterSeconds: number }
  ) {
    return reply
      .code(status)
      .send(attempt ? { error: message, code, loginAttempt: attempt } : { error: message, code });
  }

  async function requirePrincipal(request: FastifyRequest, reply: FastifyReply) {
    if (!identity) {
      await flatError(
        reply,
        503,
        IDENTITY_ERRORS.identityUnavailable,
        'Identity is unavailable without a configured database'
      );
      return null;
    }
    const token = readToken(request);
    const principal = token ? await identity.resolveSession(token) : null;
    if (!principal) {
      await flatError(reply, 401, IDENTITY_ERRORS.invalidCredentials, 'Authentication required');
      return null;
    }
    return principal;
  }

  function toMe(user: UserRecord): MeResponse {
    return {
      id: user.id,
      tenantId: user.tenantId,
      email: user.email,
      displayName: user.displayName,
      status: user.status,
      roles: user.roles as MeResponse['roles'],
      ...(user.passwordChangeRequired ? { passwordChangeRequired: true } : {})
    };
  }

  app.get('/api/public/v1/login-config', async (): Promise<PublicLoginConfig> => ({
    hostId: 'local',
    hostname: options.hostname,
    displayName: 'KeeCo',
    passwordEnabled: identity !== null,
    emailOtpEnabled: false,
    feishuEnabled: false,
    feishuReady: false,
    dingtalkEnabled: false,
    dingtalkReady: false,
    wecomEnabled: false,
    wecomReady: false
  }));

  app.post('/api/v1/auth/login', async (request, reply) => {
    if (!identity) {
      return flatError(
        reply,
        503,
        IDENTITY_ERRORS.identityUnavailable,
        'Identity is unavailable without a configured database'
      );
    }
    const parsed = loginRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return flatError(reply, 400, IDENTITY_ERRORS.invalidLogin, 'Invalid login request');
    }
    const result = await identity.login({
      email: parsed.data.email,
      password: parsed.data.password,
      rememberMe: parsed.data.rememberMe,
      ip: request.ip ?? null,
      userAgent: request.headers['user-agent'] ?? null
    });
    if (!result.ok) {
      monitor.record({
        layer: 'L1',
        level: 'warn',
        component: 'identity',
        name: 'auth.login_failed',
        message: `Login failed (${result.code})`,
        requestId: request.id
      });
      const status = result.code === IDENTITY_ERRORS.loginLocked ? 429 : 401;
      return flatError(reply, status, result.code, result.message, result.attempt);
    }
    const ttlSeconds = Math.floor(
      (Date.parse(result.session.expiresAt) - Date.parse(result.session.createdAt)) / 1000
    );
    setSessionCookie(reply, result.sessionToken, ttlSeconds);
    monitor.record({
      layer: 'L1',
      level: 'info',
      component: 'identity',
      name: 'auth.login_succeeded',
      message: `User signed in (${result.user.id})`,
      requestId: request.id
    });
    // The legacy client requires a non-empty candidates list and always
    // continues through POST /api/v1/auth/active (AuthProcessingPage). The
    // single-tenant profile returns exactly one candidate, which the client
    // auto-activates without showing a picker.
    return {
      tenantId: result.user.tenantId,
      activeSurface: 'app' as const,
      requiresSelection: false,
      candidates: [
        {
          tenantId: result.user.tenantId,
          tenantName: result.user.tenantId,
          role: result.user.roles[0] ?? 'member',
          surface: 'app' as const
        }
      ],
      ...(result.user.passwordChangeRequired ? { passwordChangeRequired: true } : {})
    };
  });

  // Legacy two-step login: login mints the session cookie; /auth/active
  // confirms it and binds the chosen surface/tenant. Single-tenant profile:
  // the session's own tenant is the only valid choice.
  app.post('/api/v1/auth/active', async (request, reply) => {
    const principal = await requirePrincipal(request, reply);
    if (!principal) return reply;
    const body =
      request.body && typeof request.body === 'object'
        ? (request.body as { tenantId?: unknown; surface?: unknown })
        : {};
    const requestedTenant = typeof body.tenantId === 'string' ? body.tenantId : null;
    const surface =
      body.surface === 'platform' || body.surface === 'admin' || body.surface === 'app'
        ? body.surface
        : null;
    if (!surface || (requestedTenant && requestedTenant !== principal.user.tenantId)) {
      return flatError(
        reply,
        401,
        IDENTITY_ERRORS.activationInvalid,
        'Login activation is not valid for this session'
      );
    }
    return {
      tenantId: principal.user.tenantId,
      activeSurface: surface,
      ...(principal.user.passwordChangeRequired ? { passwordChangeRequired: true } : {})
    };
  });

  app.post('/api/center/v1/auth/logout', async (request, reply) => {
    const token = readToken(request);
    if (identity && token) await identity.logout(token);
    clearSessionCookie(reply);
    return {};
  });

  const meHandler = async (request: FastifyRequest, reply: FastifyReply) => {
    const principal = await requirePrincipal(request, reply);
    if (!principal) return reply;
    return toMe(principal.user);
  };
  app.get('/api/center/v1/me', meHandler);
  app.get('/api/v1/me', meHandler);
  app.get('/api/self/v1/profile', meHandler);

  app.post('/api/center/v1/auth/change-password', async (request, reply) => {
    const principal = await requirePrincipal(request, reply);
    if (!principal) return reply;
    const parsed = changePasswordRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return flatError(reply, 400, IDENTITY_ERRORS.invalidLogin, 'Invalid change-password request');
    }
    const result = await identity!.changePassword({
      userId: principal.user.id,
      sessionId: principal.session.id,
      currentPassword: parsed.data.currentPassword,
      newPassword: parsed.data.newPassword
    });
    if (!result.ok) {
      return flatError(reply, 400, result.code, result.message);
    }
    monitor.record({
      layer: 'L1',
      level: 'info',
      component: 'identity',
      name: 'auth.password_changed',
      message: `Password changed (${principal.user.id})`,
      requestId: request.id
    });
    return { passwordChangeRequired: false };
  });
}

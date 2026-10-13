import type { LoginEventWriter } from './login-events.js';
import { loginDeviceMetadata } from './login-devices.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { MonitorService } from '@keeco/monitor';
import { isEntityId } from '@keeco/ids';
import {
  changePasswordRequestSchema,
  loginRequestSchema,
  registerRequestSchema,
  provisionPersonalSpaceSchema,
  recreatePersonalSpaceSchema,
  enterPersonalSpaceSchema,
  accountProfileSchema,
  closeAccountRequestSchema,
  type MeResponse,
  type PublicLoginConfig
} from '@keeco/contracts';
import {
  IDENTITY_ERRORS,
  REGISTRATION_ERRORS,
  PersonalSpaceProvisionError,
  AccountIdentityError,
  AccountClosureError,
  PersonalSpaceBusyError,
  ParticipationError,
  type AccountIdentityService,
  type AccountLogin,
  type IdentityService,
  type UserRecord
} from '@keeco/identity';
import { readSessionToken, type SessionGuard } from './session-auth.js';

export interface AuthRouteOptions {
  /** Null when no database is configured: identity stays unavailable. */
  identity: IdentityService | null;
  writeLoginEvent?: LoginEventWriter;
  cookie: { name: string; secure: boolean };
  hostname: string;
  monitor: MonitorService;
  preparePurge?: (tenantId: string) => Promise<void>;
  cleanup?: import('./personal-space-cleanup.js').PersonalSpaceCleanup;
  accounts?: AccountIdentityService;
  resolveSession?: SessionGuard['resolve'];
  publicLoginConfig?: (request: FastifyRequest) => Promise<PublicLoginConfig>;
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
    let principal;
    try {
      principal = token
        ? await (options.resolveSession ?? identity.resolveSession.bind(identity))(token)
        : null;
    } catch (error) {
      if (!(error instanceof ParticipationError)) throw error;
      await flatError(
        reply,
        error.code === 'context_selection_required' ? 409 : 403,
        error.code,
        error.message
      );
      return null;
    }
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

  const enrollCredentials = async (request: FastifyRequest, reply: FastifyReply) => {
    if (request.accountPrincipal && options.accounts) {
      if (!recreatePersonalSpaceSchema.safeParse(request.body ?? {}).success)
        return flatError(
          reply,
          400,
          'invalid_request',
          'Personal space creation accepts no account or credential fields'
        );
      try {
        return reply
          .code(201)
          .send(
            await options.accounts.createPersonalSpace(request.accountPrincipal.authentication)
          );
      } catch (error) {
        if (error instanceof PersonalSpaceProvisionError)
          return flatError(
            reply,
            error.code === 'personal_space_exists' ? 409 : 403,
            error.code,
            error.message
          );
        throw error;
      }
    }
    const principal = await requirePrincipal(request, reply);
    if (!principal || !identity) return;
    const parsed = provisionPersonalSpaceSchema.safeParse(request.body);
    if (!parsed.success)
      return flatError(reply, 400, 'invalid_registration', 'Invalid enrollment request');
    try {
      const result = await identity.provisionPersonalSpace({
        userId: principal.user.id,
        ...parsed.data,
        ...loginDeviceMetadata(request)
      });
      if (!result.ok)
        return flatError(
          reply,
          result.code === REGISTRATION_ERRORS.emailAlreadyRegistered ? 409 : 400,
          result.code,
          result.message
        );
      const ttl = Math.floor(
        (Date.parse(result.session.expiresAt) - Date.parse(result.session.createdAt)) / 1000
      );
      setSessionCookie(reply, result.sessionToken, ttl);
      const promoted = await options.accounts?.activatePersonal(
        result.user.id,
        parsed.data.password,
        loginDeviceMetadata(request)
      );
      if (promoted) setAccountCookie(reply, promoted);
      return reply.code(201).send({ contextId: result.user.id, tenantId: result.user.tenantId });
    } catch (error) {
      if (!(error instanceof PersonalSpaceProvisionError)) throw error;
      return flatError(
        reply,
        error.code === 'personal_space_exists'
          ? 409
          : error.code === 'personal_provision_unavailable'
            ? 503
            : 403,
        error.code,
        error.message
      );
    }
  };
  app.post('/api/v1/account/credentials', enrollCredentials);
  // Compatibility entry for older clients; no workspace navigation is implied.
  app.post('/api/v1/account/personal-space', enrollCredentials);

  function setAccountCookie(reply: FastifyReply, login: AccountLogin): void {
    // Fastify accumulates Set-Cookie headers; retire the just-minted legacy
    // cookie instead of sending two cookies with the same name.
    reply.removeHeader('set-cookie');
    setSessionCookie(
      reply,
      login.token,
      Math.floor(
        (Date.parse(login.principal.session.expiresAt) -
          Date.parse(login.principal.session.createdAt)) /
          1000
      )
    );
  }

  // A managed organization's credential never grants access to personal data.
  const authenticateAccount = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!identity || !options.accounts)
      return flatError(reply, 503, 'personal_provision_unavailable', '账号服务暂不可用');
    const parsed = enterPersonalSpaceSchema.safeParse(request.body ?? {});
    if (!parsed.success) return flatError(reply, 400, 'invalid_request', '请输入个人账号密码');
    let login: AccountLogin | null = null;
    let accepted = false;
    try {
      let account = request.accountPrincipal;
      if (!account) {
        const source = await requirePrincipal(request, reply);
        if (!source) return;
        if (!parsed.data.password)
          return flatError(reply, 400, 'password_required', '请输入个人账号密码');
        login = await options.accounts.login({
          email: source.user.email,
          password: parsed.data.password,
          ...loginDeviceMetadata(request)
        });
        if (
          !login ||
          !('accountId' in source) ||
          login.principal.authentication.accountId !== source.accountId
        ) {
          options.accounts.recordLoginFailure(source.user.email, request.ip ?? null);
          return flatError(reply, 401, 'invalid_credentials', '个人账号密码不正确');
        }
        account = login.principal;
      }
      const contextId = await options.accounts.ensureOwnerContext(account.authentication);
      const user = contextId ? await identity.userById(contextId) : null;
      if (!user || user.status !== 'active')
        return flatError(reply, 409, 'account_unavailable', '账号暂时不可用，请重新登录');
      if (login) setAccountCookie(reply, login);
      accepted = true;
      return { contextId: user.id, tenantId: user.tenantId };
    } catch (error) {
      if (!(error instanceof AccountIdentityError)) throw error;
      return flatError(
        reply,
        error.code === 'login_locked' ? 429 : 403,
        error.code,
        error.code === 'login_locked' ? '尝试次数过多，请稍后重试' : '个人账号暂不可用'
      );
    } finally {
      if (login && !accepted) await options.accounts.logout(login.token);
    }
  };
  app.post('/api/v1/account/credentials/authenticate', authenticateAccount);
  app.post('/api/v1/account/personal-space/enter', authenticateAccount);

  app.get('/api/v1/account/profile', async (request, reply) => {
    const account = request.accountPrincipal;
    if (!account)
      return flatError(
        reply,
        401,
        'account_authentication_required',
        'Independent account authentication required'
      );
    return accountProfileSchema.parse({
      accountId: account.authentication.accountId,
      email: account.email,
      displayName: account.displayName
    });
  });

  app.post('/api/v1/account/password', async (request, reply) => {
    const account = request.accountPrincipal;
    if (!account || !options.accounts)
      return flatError(
        reply,
        401,
        'account_authentication_required',
        'Independent account authentication required'
      );
    const parsed = changePasswordRequestSchema.safeParse(request.body);
    if (!parsed.success)
      return flatError(reply, 400, 'invalid_password', 'Invalid password request');
    try {
      await options.accounts.changePassword(
        account.authentication,
        parsed.data.currentPassword,
        parsed.data.newPassword
      );
      return { passwordChangeRequired: false };
    } catch (error) {
      if (!(error instanceof AccountIdentityError)) throw error;
      return flatError(reply, error.code === 'login_locked' ? 429 : 400, error.code, error.message);
    }
  });

  app.get('/api/v1/account/login-methods', async (request, reply) => {
    if (!request.accountPrincipal || !options.accounts)
      return flatError(
        reply,
        401,
        'account_authentication_required',
        'Independent account authentication required'
      );
    return options.accounts.loginMethods(request.accountPrincipal.authentication);
  });
  const credentialOperation =
    (operation: 'setup' | 'unlink') => async (request: FastifyRequest, reply: FastifyReply) => {
      if (!request.accountPrincipal || !options.accounts)
        return flatError(
          reply,
          401,
          'account_authentication_required',
          'Independent account authentication required'
        );
      const body = request.body as {
        newPassword?: unknown;
        currentPassword?: unknown;
        bindingId?: unknown;
      } | null;
      if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).some(
          (key) =>
            !(operation === 'setup' ? ['newPassword'] : ['bindingId', 'currentPassword']).includes(
              key
            )
        ) ||
        (operation === 'setup'
          ? typeof body.newPassword !== 'string' || body.newPassword.length > 256
          : typeof body.currentPassword !== 'string' ||
            body.currentPassword.length > 256 ||
            !isEntityId(body.bindingId))
      )
        return flatError(reply, 400, 'invalid_password', 'Invalid credential request');
      try {
        if (operation === 'setup')
          await options.accounts.setInitialPassword(
            request.accountPrincipal.authentication,
            body.newPassword as string
          );
        else
          await options.accounts.unlinkFeishu(
            request.accountPrincipal.authentication,
            body.bindingId as string,
            body.currentPassword as string
          );
        return { ok: true };
      } catch (error) {
        if (error instanceof AccountIdentityError)
          return flatError(reply, error.statusCode, error.code, error.message);
        throw error;
      }
    };
  app.post('/api/v1/account/password/setup', credentialOperation('setup'));
  app.post('/api/v1/account/login-methods/feishu/unlink', credentialOperation('unlink'));

  app.get('/api/public/v1/login-config', async (request): Promise<PublicLoginConfig> =>
    options.publicLoginConfig
      ? options.publicLoginConfig(request)
      : {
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
        }
  );

  /**
   * D8 self-service registration (default ToC posture, no prerequisites):
   * one atomic transaction lands the personal tenant + user (tenant_admin) +
   * directory binding, and the response mints the session — register and land
   * directly in the workspace. The response shape mirrors login so the legacy
   * AuthProcessingPage flow (/api/v1/auth/active) applies unchanged.
   */
  app.post('/api/v1/auth/register', async (request, reply) => {
    if (!identity) {
      return flatError(
        reply,
        503,
        IDENTITY_ERRORS.identityUnavailable,
        'Identity is unavailable without a configured database'
      );
    }
    const parsed = registerRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return flatError(
        reply,
        400,
        REGISTRATION_ERRORS.invalidRegistration,
        'Invalid registration request'
      );
    }
    if (options.accounts) {
      try {
        const created = await options.accounts.register({
          ...parsed.data,
          ...loginDeviceMetadata(request)
        });
        setAccountCookie(reply, created.login);
        return reply.code(201).send({
          accountId: created.login.principal.authentication.accountId,
          tenantId: created.tenantId,
          activeSurface: 'app',
          requiresSelection: false,
          candidates: [
            {
              tenantId: created.tenantId,
              tenantName: created.tenantId,
              role: 'tenant_admin',
              surface: 'app'
            }
          ]
        });
      } catch (error) {
        if (error instanceof AccountIdentityError)
          return flatError(reply, error.statusCode, error.code, error.message);
        throw error;
      }
    }
    const result = await identity.registerPersonalAccount({
      email: parsed.data.email,
      password: parsed.data.password,
      ...(parsed.data.displayName !== undefined ? { displayName: parsed.data.displayName } : {}),
      ...loginDeviceMetadata(request)
    });
    if (!result.ok) {
      const status = result.code === REGISTRATION_ERRORS.emailAlreadyRegistered ? 409 : 400;
      monitor.record({
        layer: 'L1',
        level: 'warn',
        component: 'identity',
        name: 'auth.register_failed',
        message: `Registration failed (${result.code})`,
        requestId: request.id
      });
      return flatError(reply, status, result.code, result.message);
    }
    const ttlSeconds = Math.floor(
      (Date.parse(result.session.expiresAt) - Date.parse(result.session.createdAt)) / 1000
    );
    setSessionCookie(reply, result.sessionToken, ttlSeconds);
    monitor.record({
      layer: 'L1',
      level: 'info',
      component: 'identity',
      name: 'auth.register_succeeded',
      message: `Personal account registered (${result.user.id}, tenant ${result.user.tenantId})`,
      requestId: request.id
    });
    reply.code(201);
    return {
      tenantId: result.user.tenantId,
      activeSurface: 'app' as const,
      requiresSelection: false,
      candidates: [
        {
          tenantId: result.user.tenantId,
          tenantName: result.user.tenantId,
          role: 'tenant_admin',
          surface: 'app' as const
        }
      ]
    };
  });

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
    let accountLocked = false;
    try {
      const account = await options.accounts?.login({
        ...parsed.data,
        ...loginDeviceMetadata(request)
      });
      if (account) {
        const contextId = await options.accounts!.ensureOwnerContext(
          account.principal.authentication
        );
        const user = contextId ? await identity.userById(contextId) : null;
        await options.writeLoginEvent?.(request, {
          method: 'password',
          result: 'success',
          accountId: account.principal.authentication.accountId
        });
        setAccountCookie(reply, account);
        return {
          accountId: account.principal.authentication.accountId,
          ...(user ? { tenantId: user.tenantId } : {}),
          activeSurface: 'app',
          requiresSelection: !user,
          candidates: user
            ? [
                {
                  tenantId: user.tenantId,
                  tenantName: user.tenantId,
                  role: user.roles[0] ?? 'member',
                  surface: 'app'
                }
              ]
            : []
        };
      }
    } catch (error) {
      if (!(error instanceof AccountIdentityError)) throw error;
      if (error.code !== 'login_locked') {
        await options.writeLoginEvent?.(request, {
          method: 'password',
          result: 'failure',
          email: parsed.data.email,
          reason: error.code
        });
        return flatError(reply, 401, error.code, error.message);
      }
      accountLocked = true;
    }
    const result = await identity.login({
      email: parsed.data.email,
      password: parsed.data.password,
      rememberMe: parsed.data.rememberMe,
      ...loginDeviceMetadata(request)
    });
    if (!result.ok) {
      await options.writeLoginEvent?.(request, {
        method: 'password',
        result:
          accountLocked || result.code === IDENTITY_ERRORS.loginLocked ? 'limited' : 'failure',
        email: parsed.data.email,
        reason: result.code,
        remainingAttempts: result.attempt?.remaining ?? 0,
        failureCount: result.attempt ? result.attempt.maximum - result.attempt.remaining : 0
      });
      options.accounts?.recordLoginFailure(parsed.data.email, request.ip ?? null);
      if (accountLocked)
        return flatError(
          reply,
          429,
          IDENTITY_ERRORS.loginLocked,
          'Too many failed attempts; try again later'
        );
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
    const promoted = await options.accounts?.activatePersonal(
      result.user.id,
      parsed.data.password,
      {
        ...loginDeviceMetadata(request),
        rememberMe: parsed.data.rememberMe
      }
    );
    await options.writeLoginEvent?.(request, {
      method: 'password',
      result: 'success',
      userId: result.user.id
    });
    setSessionCookie(reply, result.sessionToken, ttlSeconds);
    if (promoted) setAccountCookie(reply, promoted);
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
      accountId:
        promoted?.principal.authentication.accountId ??
        (await options.accounts?.accountIdForUser(result.user.id)),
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

  const logout = async (request: FastifyRequest, reply: FastifyReply) => {
    const token = readToken(request);
    if (identity && token) await identity.logout(token);
    if (token) await options.accounts?.logout(token);
    clearSessionCookie(reply);
    return {};
  };
  app.post('/api/v1/auth/logout', logout);
  app.post('/api/center/v1/auth/logout', logout);

  const meHandler = async (request: FastifyRequest, reply: FastifyReply) => {
    const principal = await requirePrincipal(request, reply);
    if (!principal) return reply;
    const accountId =
      ('accountId' in principal ? principal.accountId : undefined) ??
      (await options.accounts?.accountIdForUser(principal.user.id));
    if (options.accounts && !accountId)
      return flatError(reply, 403, 'account_unavailable', 'Account identity is unavailable');
    return { ...toMe(principal.user), ...(accountId ? { accountId } : {}) };
  };
  app.get('/api/center/v1/me', meHandler);
  app.get('/api/v1/me', meHandler);
  app.get('/api/self/v1/profile', meHandler);

  const changePassword = async (request: FastifyRequest, reply: FastifyReply) => {
    const principal = await requirePrincipal(request, reply);
    if (!principal) return reply;
    const parsed = changePasswordRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return flatError(reply, 400, IDENTITY_ERRORS.invalidLogin, 'Invalid change-password request');
    }
    if (request.accountPrincipal && options.accounts) {
      try {
        await options.accounts.changePassword(
          request.accountPrincipal.authentication,
          parsed.data.currentPassword,
          parsed.data.newPassword
        );
        return { passwordChangeRequired: false };
      } catch (error) {
        if (!(error instanceof AccountIdentityError)) throw error;
        return flatError(reply, 400, error.code, error.message);
      }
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
  };
  app.post('/api/v1/auth/change-password', changePassword);
  app.post('/api/center/v1/auth/change-password', changePassword);

  /**
   * D7 consumer deletion right: the authenticated owner purges their whole
   * personal space (one atomic transaction — user, sessions incl. the calling
   * one, bindings, tenant anchor; tombstone audit at the platform anchor).
   * Defined only for kind='personal': organization tenants answer 404
   * not_personal_space — the concept does not exist there (same rule as the
   * kind-gated governance surfaces). Success clears the session cookie; the
   * purged session dies with the space.
   */
  // The unguessable receipt remains usable after its owner's session is erased.
  app.get('/api/v1/account/deletion-status', async (request, reply) => {
    const id = (request.query as { id?: string }).id ?? '';
    if (!isEntityId(id) && !/^del_[a-f0-9]{32}$/.test(id))
      return reply.code(404).send({ error: 'Deletion receipt not found' });
    const deletion = await options.cleanup?.status(id);
    if (!deletion) return reply.code(404).send({ error: 'Deletion receipt not found' });
    return { deletion };
  });

  app.get('/api/v1/account/closure-status', async (request, reply) => {
    const id = (request.query as { id?: string }).id ?? '';
    if (!isEntityId(id) && !/^acl_[a-f0-9]{32}$/.test(id))
      return reply.code(404).send({ error: 'Closure receipt not found' });
    const closure = await options.accounts?.closureStatus(id);
    if (!closure) return reply.code(404).send({ error: 'Closure receipt not found' });
    return { closure };
  });
  app.get('/api/v1/account/closure-preview', async (request, reply) => {
    if (!request.accountPrincipal || !options.accounts)
      return flatError(
        reply,
        401,
        'account_authentication_required',
        'Independent account authentication required'
      );
    try {
      return await options.accounts.previewClosure(request.accountPrincipal.authentication);
    } catch (error) {
      if (!(error instanceof AccountIdentityError)) throw error;
      return flatError(reply, error.statusCode, error.code, error.message);
    }
  });
  const closeAccount = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.accountPrincipal || !options.accounts)
      return flatError(
        reply,
        401,
        'account_authentication_required',
        'Independent account authentication required'
      );
    const parsed = closeAccountRequestSchema.safeParse(request.body);
    if (!parsed.success)
      return flatError(
        reply,
        400,
        'invalid_account_closure',
        'Current password and explicit account closure confirmation required'
      );
    try {
      const result = await options.accounts.closeAccount(
        request.accountPrincipal.authentication,
        parsed.data.currentPassword
      );
      clearSessionCookie(reply);
      for (const id of result.deletionIds) {
        try {
          await options.cleanup?.finish(id);
        } catch {
          /* Durable work remains pending; retry is owned by the cleanup service. */
        }
      }
      const closure = await options.accounts.closureStatus(result.id);
      return reply.code(closure?.status === 'completed' ? 200 : 202).send({ closure });
    } catch (error) {
      if (error instanceof AccountIdentityError)
        return flatError(reply, error.statusCode, error.code, error.message);
      if (error instanceof AccountClosureError)
        return reply
          .code(409)
          .send({ code: error.code, error: error.message, blockers: error.blockers });
      if (error instanceof PersonalSpaceBusyError)
        return flatError(reply, 409, 'personal_space_busy', error.message);
      throw error;
    }
  };
  app.post('/api/v1/account/close', closeAccount);

  const purgeSpace = async (
    request: FastifyRequest,
    reply: FastifyReply,
    keepAccountSession: boolean
  ) => {
    const principal = await requirePrincipal(request, reply);
    if (!principal) return reply;
    await options.preparePurge?.(principal.user.tenantId);
    const result = await identity!.purgeOwnAccount(principal.user.id);
    if (!result.ok) {
      return flatError(
        reply,
        result.code === 'personal_space_busy' || result.code === 'account_closure_pending'
          ? 409
          : 404,
        result.code,
        result.message
      );
    }
    if (!keepAccountSession) {
      const token = readToken(request);
      if (token) await options.accounts?.logout(token);
      clearSessionCookie(reply);
    }
    if (result.deletion) {
      try {
        await options.cleanup?.finish(result.deletion.id);
      } catch {
        /* Durable work remains pending. */
      }
      const deletion = (await options.cleanup?.status(result.deletion.id)) ?? result.deletion;
      return reply
        .code(deletion.status === 'completed' ? 200 : 202)
        .send({ ok: deletion.status === 'completed', deletion });
    }
    monitor.record({
      layer: 'L1',
      level: 'info',
      component: 'identity',
      name: 'auth.account_purged',
      message: `Personal space purged (${principal.user.id}, tenant ${principal.user.tenantId})`,
      requestId: request.id
    });
    return { ok: true };
  };
  app.post('/api/v1/account/purge', (request, reply) => {
    // Same closure handler: never report space-only deletion as account closure.
    if (request.accountPrincipal) return closeAccount(request, reply);
    return purgeSpace(request, reply, false);
  });
  app.post('/api/v1/account/personal-space/delete', (request, reply) => {
    if (!request.accountPrincipal)
      return flatError(
        reply,
        401,
        'account_authentication_required',
        'Independent account authentication required'
      );
    return purgeSpace(request, reply, true);
  });
}

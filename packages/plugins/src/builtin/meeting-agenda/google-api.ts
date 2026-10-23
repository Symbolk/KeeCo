import { z } from 'zod';
import { ConnectorInvokeError } from '@keeco/connections';

export const GOOGLE_CALENDAR_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/calendar.readonly'
];
export const googleAppInput = z
  .object({
    clientId: z.string().regex(/^[A-Za-z0-9_-]{5,200}\.apps\.googleusercontent\.com$/),
    clientType: z.enum(['web', 'desktop']).default('web'),
    clientSecret: z.string().min(8).max(512).optional()
  })
  .strict()
  .refine((app) => app.clientType === 'desktop' || !!app.clientSecret, {
    message: 'Web clients require a secret'
  });
export type GoogleApp = z.infer<typeof googleAppInput>;
export const googleCredential = googleAppInput.safeExtend({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresAt: z.number(),
  refreshExpiresAt: z.number().nullable(),
  subject: z.string().min(1),
  label: z.string(),
  scopes: z.array(z.string())
});
export type GoogleCredential = z.infer<typeof googleCredential>;

export function createGoogleCalendarApi(fetchImpl: typeof fetch = fetch, now = () => Date.now()) {
  async function json(
    url: string,
    token?: string,
    form?: Record<string, string>,
    signal?: AbortSignal
  ) {
    try {
      const response = await fetchImpl(url, {
        method: form ? 'POST' : 'GET',
        redirect: 'error',
        headers: {
          accept: 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {})
        },
        ...(form ? { body: new URLSearchParams(form).toString() } : {}),
        signal: AbortSignal.any([AbortSignal.timeout(15_000), ...(signal ? [signal] : [])])
      });
      if (response.status === 401)
        throw new ConnectorInvokeError('google_token_expired', 'Google 授权已过期', true, true);
      if (!response.body) throw new Error();
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        while (true) {
          const next = await reader.read();
          if (next.done) break;
          length += next.value.byteLength;
          if (length > 2 * 1024 * 1024) throw new Error();
          chunks.push(next.value);
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      const result = z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      if (form && result['error'] === 'invalid_grant')
        throw new ConnectorInvokeError('google_reauthorization_required', '请重新授权 Google 日历');
      if (!response.ok || result['error']) throw new Error();
      return result;
    } catch (cause) {
      if (cause instanceof ConnectorInvokeError) throw cause;
      throw new ConnectorInvokeError(
        'google_request_failed',
        'Google 请求失败，请检查授权或稍后重试'
      );
    }
  }
  async function identity(accessToken: string) {
    const user = z
      .object({
        sub: z.string().min(1).max(255),
        email: z.string().max(500).optional(),
        email_verified: z.boolean().optional()
      })
      .parse(await json('https://openidconnect.googleapis.com/v1/userinfo', accessToken));
    return {
      subject: user.sub,
      label: user.email_verified && user.email ? user.email : 'Google 账号'
    };
  }
  async function token(
    app: GoogleApp,
    grant: Record<string, string>,
    previous?: GoogleCredential
  ): Promise<GoogleCredential> {
    const raw = await json('https://oauth2.googleapis.com/token', undefined, {
      client_id: app.clientId,
      ...(app.clientSecret ? { client_secret: app.clientSecret } : {}),
      ...grant
    });
    const value = z
      .object({
        access_token: z.string().min(1),
        expires_in: z.number().positive().max(86400),
        refresh_token: z.string().min(1).optional(),
        refresh_token_expires_in: z.number().positive().optional(),
        scope: z.string().optional()
      })
      .parse(raw);
    const scopes = value.scope?.split(/\s+/).filter(Boolean) ?? previous?.scopes ?? [];
    const refreshToken = value.refresh_token ?? previous?.refreshToken;
    if (
      !refreshToken ||
      !scopes.includes('openid') ||
      !scopes.includes('https://www.googleapis.com/auth/calendar.readonly')
    )
      throw new ConnectorInvokeError(
        'google_reauthorization_required',
        '请重新授权 Google 日历读取和离线访问'
      );
    const verified = await identity(value.access_token);
    return {
      clientId: app.clientId,
      clientType: app.clientType,
      ...(app.clientSecret ? { clientSecret: app.clientSecret } : {}),
      ...verified,
      scopes,
      accessToken: value.access_token,
      refreshToken,
      expiresAt: now() + value.expires_in * 1000,
      refreshExpiresAt: value.refresh_token_expires_in
        ? now() + value.refresh_token_expires_in * 1000
        : refreshToken === previous?.refreshToken
          ? previous.refreshExpiresAt
          : null
    };
  }
  return {
    now,
    identity,
    token,
    request: (path: string, accessToken: string, signal?: AbortSignal) =>
      json(`https://www.googleapis.com/calendar/v3/${path}`, accessToken, undefined, signal)
  };
}
export type GoogleCalendarApi = ReturnType<typeof createGoogleCalendarApi>;

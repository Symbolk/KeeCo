import { z } from 'zod';
import { ConnectorInvokeError } from '@keeco/connections';

export const OUTLOOK_CALENDAR_SCOPES = [
  'openid',
  'profile',
  'offline_access',
  'https://graph.microsoft.com/Calendars.Read'
];
export const outlookAppInput = z
  .object({
    clientId: z.string().uuid(),
    clientType: z.enum(['web', 'desktop']).default('web'),
    clientSecret: z.string().min(8).max(512).optional()
  })
  .strict()
  .refine((app) => app.clientType === 'desktop' || !!app.clientSecret, {
    message: 'Web clients require a secret'
  });
export type OutlookApp = z.infer<typeof outlookAppInput>;
export const outlookCredential = outlookAppInput.safeExtend({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresAt: z.number(),
  subject: z.string().min(1),
  label: z.string(),
  scopes: z.array(z.string())
});
export type OutlookCredential = z.infer<typeof outlookCredential>;

export function createOutlookCalendarApi(fetchImpl: typeof fetch = fetch, now = () => Date.now()) {
  async function json(
    url: string,
    token?: string,
    form?: Record<string, string>,
    signal?: AbortSignal,
    timeZone = 'UTC'
  ) {
    try {
      const response = await fetchImpl(url, {
        method: form ? 'POST' : 'GET',
        redirect: 'error',
        headers: {
          accept: 'application/json',
          ...(token
            ? {
                authorization: `Bearer ${token}`,
                Prefer: `IdType="ImmutableId", outlook.timezone="${timeZone}", outlook.body-content-type="text"`
              }
            : {}),
          ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {})
        },
        ...(form ? { body: new URLSearchParams(form).toString() } : {}),
        signal: AbortSignal.any([AbortSignal.timeout(15_000), ...(signal ? [signal] : [])])
      });
      if (response.status === 401)
        throw new ConnectorInvokeError('outlook_token_expired', 'Outlook 授权已过期', true, true);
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
      if (
        form &&
        ['invalid_grant', 'interaction_required', 'consent_required'].includes(
          String(result['error'])
        )
      )
        throw new ConnectorInvokeError(
          'outlook_reauthorization_required',
          '请重新授权 Outlook 日历'
        );
      if (!response.ok || result['error']) throw new Error();
      return result;
    } catch (cause) {
      if (cause instanceof ConnectorInvokeError) throw cause;
      throw new ConnectorInvokeError(
        'outlook_request_failed',
        'Outlook 请求失败，请检查授权或稍后重试'
      );
    }
  }
  async function identity(accessToken: string) {
    const user = z
      .object({ sub: z.string().min(1).max(255), name: z.string().max(500).optional() })
      .parse(await json('https://graph.microsoft.com/oidc/userinfo', accessToken));
    return { subject: user.sub, label: user.name || 'Microsoft 账号' };
  }
  async function token(
    app: OutlookApp,
    grant: Record<string, string>,
    previous?: OutlookCredential
  ): Promise<OutlookCredential> {
    const raw = await json(
      'https://login.microsoftonline.com/common/oauth2/v2.0/token',
      undefined,
      {
        client_id: app.clientId,
        ...(app.clientSecret ? { client_secret: app.clientSecret } : {}),
        scope: OUTLOOK_CALENDAR_SCOPES.join(' '),
        ...grant
      }
    );
    const value = z
      .object({
        access_token: z.string().min(1),
        expires_in: z.number().positive().max(86400),
        refresh_token: z.string().min(1).optional(),
        scope: z.string().optional()
      })
      .parse(raw);
    const scopes = value.scope?.split(/\s+/).filter(Boolean) ?? previous?.scopes ?? [];
    const refreshToken = value.refresh_token ?? previous?.refreshToken;
    if (
      !refreshToken ||
      !scopes.includes('openid') ||
      !scopes.some(
        (scope) =>
          scope === 'Calendars.Read' || scope === 'https://graph.microsoft.com/Calendars.Read'
      )
    )
      throw new ConnectorInvokeError(
        'outlook_reauthorization_required',
        '请重新授权 Outlook 日历读取和离线访问'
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
      expiresAt: now() + value.expires_in * 1000
    };
  }
  return {
    now,
    identity,
    token,
    request: (url: string, accessToken: string, signal?: AbortSignal, timeZone = 'UTC') => {
      const target = new URL(url);
      if (
        target.origin !== 'https://graph.microsoft.com' ||
        !target.pathname.startsWith('/v1.0/me/') ||
        target.username ||
        target.password ||
        target.hash ||
        !/^[A-Za-z0-9 _+:/.-]{1,128}$/.test(timeZone)
      )
        throw new ConnectorInvokeError('outlook_request_invalid', 'Outlook 日历请求无效');
      return json(target.toString(), accessToken, undefined, signal, timeZone);
    }
  };
}
export type OutlookCalendarApi = ReturnType<typeof createOutlookCalendarApi>;

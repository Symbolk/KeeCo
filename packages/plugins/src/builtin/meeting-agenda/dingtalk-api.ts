import { z } from 'zod';
import { ConnectorInvokeError } from '@keeco/connections';

// Calendar.Event.Read is a console API permission, not an OAuth login scope.
export const DINGTALK_CALENDAR_SCOPES = ['openid'];
/** External path segment, never a KeeCo entity identifier. */
export const dingtalkReference = z
  .string()
  .min(1)
  .max(1024)
  .refine(
    (value) =>
      value !== '.' &&
      value !== '..' &&
      !/[/\\%?#]/u.test(value) &&
      ![...value].some((char) => char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127)
  );
export const dingtalkAppInput = z
  .object({
    clientId: z.string().regex(/^[A-Za-z0-9_-]{5,200}$/),
    clientSecret: z.string().min(8).max(512)
  })
  .strict();
export type DingTalkApp = z.infer<typeof dingtalkAppInput>;
export const dingtalkCredential = dingtalkAppInput.extend({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresAt: z.number(),
  subject: z.string().min(1),
  unionId: z.string().min(1),
  label: z.string()
});
export type DingTalkCredential = z.infer<typeof dingtalkCredential>;

/** Fixed delegated-user endpoints. No enterprise app token or arbitrary user lookup. */
export function createDingTalkCalendarApi(fetchImpl: typeof fetch = fetch, now = () => Date.now()) {
  async function json(
    path: string,
    accessToken?: string,
    body?: Record<string, string>,
    signal?: AbortSignal
  ) {
    try {
      const response = await fetchImpl(`https://api.dingtalk.com/v1.0/${path}`, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        headers: {
          accept: 'application/json',
          ...(accessToken ? { 'x-acs-dingtalk-access-token': accessToken } : {}),
          ...(body ? { 'content-type': 'application/json' } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.any([AbortSignal.timeout(15_000), ...(signal ? [signal] : [])])
      });
      if (response.status === 401)
        throw new ConnectorInvokeError('dingtalk_token_expired', '钉钉授权已过期', true, true);
      if (!response.body) throw new Error();
      const reader = response.body.getReader(),
        chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const next = await reader.read();
          if (next.done) break;
          size += next.value.byteLength;
          if (size > 2 * 1024 * 1024) throw new Error();
          chunks.push(next.value);
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      const value = z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      if (!response.ok || value['code'] || value['error']) throw new Error();
      return value;
    } catch (cause) {
      if (cause instanceof ConnectorInvokeError) throw cause;
      throw new ConnectorInvokeError(
        'dingtalk_request_failed',
        '钉钉请求失败，请检查授权或稍后重试'
      );
    }
  }
  async function identity(accessToken: string) {
    const value = z
      .object({
        openId: z.string().min(1).max(1024),
        unionId: z.string().min(1).max(1024),
        nick: z.string().max(500).optional()
      })
      .parse(await json('contact/users/me', accessToken));
    return { subject: value.openId, unionId: value.unionId, label: value.nick || '钉钉账号' };
  }
  async function token(
    app: DingTalkApp,
    grant: Record<string, string>,
    previous?: DingTalkCredential
  ): Promise<DingTalkCredential> {
    const refresh = grant['grant_type'] === 'refresh_token';
    const raw = await json('oauth2/userAccessToken', undefined, {
      clientId: app.clientId,
      clientSecret: app.clientSecret,
      grantType: refresh ? 'refresh_token' : 'authorization_code',
      ...(refresh ? { refreshToken: grant['refresh_token']! } : { code: grant['code']! })
    });
    const value = z
      .object({
        accessToken: z.string().min(1),
        refreshToken: z.string().min(1).optional(),
        expireIn: z.number().positive().max(86400)
      })
      .parse(raw);
    const refreshToken = value.refreshToken ?? previous?.refreshToken;
    if (!refreshToken)
      throw new ConnectorInvokeError('dingtalk_refresh_missing', '请重新授权钉钉日历');
    // This response has no granted-scope list. Reading the calendar, not the requested
    // scope string, proves access. The connector probes it before installing a grant.
    return {
      clientId: app.clientId,
      clientSecret: app.clientSecret,
      ...(await identity(value.accessToken)),
      accessToken: value.accessToken,
      refreshToken,
      expiresAt: now() + value.expireIn * 1000
    };
  }
  const calendars = (accessToken: string, unionId: string, signal?: AbortSignal) =>
    json(
      `calendar/users/${encodeURIComponent(dingtalkReference.parse(unionId))}/calendars`,
      accessToken,
      undefined,
      signal
    );
  const events = (
    accessToken: string,
    unionId: string,
    calendarId: string,
    query: URLSearchParams,
    signal?: AbortSignal
  ) =>
    json(
      `calendar/users/${encodeURIComponent(dingtalkReference.parse(unionId))}/calendars/${encodeURIComponent(dingtalkReference.parse(calendarId))}/eventsview?${query}`,
      accessToken,
      undefined,
      signal
    );
  async function probe(accessToken: string, signal?: AbortSignal) {
    const from = new Date(now()).toISOString(),
      to = new Date(now() + 60000).toISOString();
    const query = new URLSearchParams({ timeMin: from, timeMax: to, maxResults: '1' });
    z.object({ events: z.array(z.unknown()), nextToken: z.string().nullish() }).parse(
      await json(
        `calendar/me/calendars/primary/eventsview?${query}`,
        accessToken,
        undefined,
        signal
      )
    );
  }
  return { now, identity, token, calendars, events, probe };
}
export type DingTalkCalendarApi = ReturnType<typeof createDingTalkCalendarApi>;

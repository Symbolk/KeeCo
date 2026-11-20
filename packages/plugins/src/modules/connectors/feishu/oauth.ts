import type { ProviderDefinitionHooks } from '@keeco/connections';

export const FEISHU_TOKEN_URL = 'https://accounts.feishu.cn/oauth/v3/token';

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function expiry(seconds: unknown, now: number): number {
  if (typeof seconds !== 'number' || !Number.isSafeInteger(seconds) || seconds <= 0)
    throw new Error('飞书令牌有效期无效');
  const expires = now + seconds * 1000;
  if (!Number.isFinite(new Date(expires).getTime())) throw new Error('飞书令牌有效期无效');
  return expires;
}

/** v3 success metadata is authoritative; missing scope or lifetime is not a grant. */
export function parseFeishuOAuthToken(value: unknown, now = Date.now()) {
  const data = object(value);
  if (
    !data ||
    data['code'] !== 0 ||
    data['error'] !== undefined ||
    !text(data['access_token']) ||
    data['token_type'] !== 'Bearer' ||
    typeof data['scope'] !== 'string'
  )
    throw new Error('飞书令牌响应无效');
  const expiresAt = new Date(expiry(data['expires_in'], now)).toISOString();
  const grantedScopes = [...new Set(data['scope'].split(' ').filter(Boolean))];
  const hasRefresh = data['refresh_token'] !== undefined;
  if (hasRefresh && !text(data['refresh_token'])) throw new Error('飞书刷新令牌无效');
  return {
    credential: {
      token: data['access_token'],
      ...(hasRefresh
        ? {
            refreshToken: data['refresh_token'] as string,
            refreshExpiresAt: expiry(data['refresh_token_expires_in'], now)
          }
        : {})
    },
    expiresAt,
    grantedScopes
  };
}

const rejectedGrantCodes = new Set([
  20008, 20009, 20010, 20024, 20026, 20037, 20048, 20064, 20066, 20069, 20073
]);

export const refreshFeishuCredential: NonNullable<ProviderDefinitionHooks['refresh']> = async ({
  credential,
  app,
  grantedScopes,
  fetch
}) => {
  const current = object(credential);
  if (!current || !text(current['refreshToken']) || !app?.clientId || !app.clientSecret)
    return { kind: 'unavailable' };
  if (
    typeof current['refreshExpiresAt'] !== 'number' ||
    !Number.isFinite(current['refreshExpiresAt']) ||
    current['refreshExpiresAt'] <= Date.now() ||
    !text(current['subject']) ||
    !text(current['tenant']) ||
    !text(current['label'])
  )
    return { kind: 'expired' };
  const response = await fetch(FEISHU_TOKEN_URL, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: app.clientId,
      client_secret: app.clientSecret,
      refresh_token: current['refreshToken'],
      scope: [...new Set(grantedScopes)].join(' ')
    }).toString()
  });
  const data = object(await response.json());
  if (!response.ok || !data || data['code'] !== 0 || data['error'] !== undefined) {
    return {
      kind:
        response.status === 400 &&
        typeof data?.['code'] === 'number' &&
        rejectedGrantCodes.has(data['code'])
          ? 'expired'
          : 'unavailable'
    };
  }
  const parsed = parseFeishuOAuthToken(data);
  if (parsed.grantedScopes.some((scope) => !grantedScopes.includes(scope)))
    return { kind: 'unavailable' };
  // Refresh grants rotate once. Never carry the consumed token into the new revision.
  return {
    kind: 'refreshed',
    credential: {
      ...parsed.credential,
      subject: current['subject'],
      tenant: current['tenant'],
      label: current['label']
    },
    grantedScopes: parsed.grantedScopes,
    expiresAt: parsed.expiresAt
  };
};

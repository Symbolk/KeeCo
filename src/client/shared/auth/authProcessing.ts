export type OAuthProvider = 'feishu' | 'dingtalk' | 'wecom';

export const AUTH_PROCESSING_PATH = '/auth/processing';
const OAUTH_ATTEMPT_TTL_MS = 15 * 60 * 1000;
const OAUTH_ATTEMPT_PREFIX = 'tlaic.oauthAttempt.';

export interface OAuthAttempt {
  state: string;
  remember: boolean;
  createdAt: number;
  returnTo?: string;
}

export function createOAuthState(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function oauthCallbackPath(provider: OAuthProvider): string {
  return `/auth/callback?provider=${encodeURIComponent(provider)}`;
}

export function isOAuthProvider(value: string | undefined): value is OAuthProvider {
  return value === 'feishu' || value === 'dingtalk' || value === 'wecom';
}

export function resolveOAuthCallbackProvider(
  routeProvider: string | null | undefined,
  queryProvider: string | null | undefined
): OAuthProvider | undefined {
  if (routeProvider && queryProvider && routeProvider !== queryProvider) return undefined;
  const provider = queryProvider ?? routeProvider ?? undefined;
  return isOAuthProvider(provider) ? provider : undefined;
}

export function saveOAuthAttempt(
  provider: OAuthProvider,
  attempt: Omit<OAuthAttempt, 'createdAt'>
): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem(
    oauthAttemptKey(provider),
    JSON.stringify({ ...attempt, createdAt: Date.now() })
  );
}

export function readOAuthAttempt(
  provider: OAuthProvider,
  returnedState: string
): OAuthAttempt | null {
  if (typeof window === 'undefined' || !returnedState) return null;
  try {
    const raw = window.sessionStorage.getItem(oauthAttemptKey(provider));
    if (!raw) return null;
    const attempt = JSON.parse(raw) as Partial<OAuthAttempt>;
    if (
      attempt.state !== returnedState ||
      typeof attempt.remember !== 'boolean' ||
      typeof attempt.createdAt !== 'number' ||
      Date.now() - attempt.createdAt > OAUTH_ATTEMPT_TTL_MS
    ) {
      return null;
    }
    return attempt as OAuthAttempt;
  } catch {
    return null;
  }
}

export function clearOAuthAttempt(provider: OAuthProvider): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(oauthAttemptKey(provider));
}

export function clearOAuthCallbackQuery(): void {
  if (typeof window === 'undefined') return;
  window.history.replaceState(window.history.state, '', window.location.pathname);
}

function oauthAttemptKey(provider: OAuthProvider): string {
  return `${OAUTH_ATTEMPT_PREFIX}${provider}`;
}

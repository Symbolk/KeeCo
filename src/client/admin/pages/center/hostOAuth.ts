import type { HostOAuthProvider } from '@keeco/shared/api';
import type { TFunction } from 'i18next';

export function providerLabel(t: TFunction, provider: HostOAuthProvider): string {
  return t(`settings.enterprise.providers.${provider}.short`);
}

export function isHostOAuthCallbackUrl(provider: HostOAuthProvider, value: string): boolean {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:') return false;
    const queryProvider = url.searchParams.get('provider');
    return (
      (url.pathname === '/auth/callback' && queryProvider === provider) ||
      (url.pathname === `/auth/callback/${provider}` && queryProvider === null)
    );
  } catch {
    return false;
  }
}

export function isFeishuCallbackUrl(value: string): boolean {
  return isHostOAuthCallbackUrl('feishu', value);
}

const FEISHU_EVENT_PATH = '/api/center/v1/integrations/feishu/events';

export function buildFeishuEventCallbackUrl(hostname: string): string {
  const value = hostname.trim();
  if (!value) return '';
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    return `https://${url.host}${FEISHU_EVENT_PATH}`;
  } catch {
    return '';
  }
}

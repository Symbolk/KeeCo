import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setClientApp } from '../api/clientApp';
import {
  clearOAuthCallbackQuery,
  clearOAuthAttempt,
  createOAuthState,
  oauthCallbackPath,
  readOAuthAttempt,
  resolveOAuthCallbackProvider,
  saveOAuthAttempt
} from './authProcessing';

describe('authProcessing', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    setClientApp('app');
    vi.restoreAllMocks();
  });

  it('builds provider-specific callback paths', () => {
    expect(oauthCallbackPath('feishu')).toBe('/auth/callback?provider=feishu');
    expect(oauthCallbackPath('dingtalk')).toBe('/auth/callback?provider=dingtalk');
    expect(oauthCallbackPath('wecom')).toBe('/auth/callback?provider=wecom');
  });

  it('resolves both current query callbacks and legacy path callbacks', () => {
    expect(resolveOAuthCallbackProvider(undefined, 'feishu')).toBe('feishu');
    expect(resolveOAuthCallbackProvider('feishu', null)).toBe('feishu');
  });

  it('rejects unknown or conflicting callback providers', () => {
    expect(resolveOAuthCallbackProvider('unknown', null)).toBeUndefined();
    expect(resolveOAuthCallbackProvider('feishu', 'wecom')).toBeUndefined();
  });

  it('creates unique cryptographically generated OAuth states', () => {
    const first = createOAuthState();
    const second = createOAuthState();

    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(second).not.toBe(first);
  });

  it('keeps OAuth state isolated by provider', () => {
    saveOAuthAttempt('feishu', {
      state: 'feishu-state',
      remember: true,
      returnTo: '/market?manage=store'
    });

    expect(readOAuthAttempt('dingtalk', 'feishu-state')).toBeNull();
    expect(readOAuthAttempt('feishu', 'feishu-state')).toMatchObject({
      state: 'feishu-state',
      remember: true,
      returnTo: '/market?manage=store'
    });
  });

  it('shares OAuth state across consoles for the unified login', () => {
    setClientApp('platform');
    saveOAuthAttempt('feishu', { state: 'shared-state', remember: true });
    setClientApp('admin');

    expect(readOAuthAttempt('feishu', 'shared-state')).toMatchObject({ remember: true });
  });

  it('expires OAuth attempts after fifteen minutes', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000);
    saveOAuthAttempt('feishu', { state: 'state', remember: false });
    vi.spyOn(Date, 'now').mockReturnValue(1_000 + 15 * 60 * 1_000 + 1);

    expect(readOAuthAttempt('feishu', 'state')).toBeNull();
  });

  it('clears an OAuth attempt after it is consumed', () => {
    saveOAuthAttempt('feishu', { state: 'state', remember: false });
    clearOAuthAttempt('feishu');

    expect(readOAuthAttempt('feishu', 'state')).toBeNull();
  });

  it('removes OAuth credentials from the visible callback URL', () => {
    window.history.replaceState(null, '', '/auth/callback/feishu?code=secret&state=state');

    clearOAuthCallbackQuery();

    expect(window.location.pathname).toBe('/auth/callback/feishu');
    expect(window.location.search).toBe('');
  });
});

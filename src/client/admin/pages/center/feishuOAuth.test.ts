import { describe, expect, it } from 'vitest';
import { buildFeishuEventCallbackUrl, isFeishuCallbackUrl } from './hostOAuth';

describe('isFeishuCallbackUrl', () => {
  it('accepts only an HTTPS Feishu callback route', () => {
    expect(isFeishuCallbackUrl('https://platform.example.org/auth/callback?provider=feishu')).toBe(
      true
    );
    expect(isFeishuCallbackUrl('https://platform.example.org/auth/callback/feishu')).toBe(true);
    expect(isFeishuCallbackUrl('https://platform.example.org/')).toBe(false);
    expect(isFeishuCallbackUrl('http://platform.example.org/auth/callback?provider=feishu')).toBe(
      false
    );
  });
});

describe('buildFeishuEventCallbackUrl', () => {
  it('builds the host-scoped inbound event endpoint', () => {
    expect(buildFeishuEventCallbackUrl('platform.example.org')).toBe(
      'https://platform.example.org/api/center/v1/integrations/feishu/events'
    );
    expect(buildFeishuEventCallbackUrl('http://localhost:8080/ignored')).toBe(
      'https://localhost:8080/api/center/v1/integrations/feishu/events'
    );
    expect(buildFeishuEventCallbackUrl('')).toBe('');
  });
});

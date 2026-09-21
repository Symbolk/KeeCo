import { describe, expect, it } from 'vitest';
import { buildFeishuEventCallbackUrl, isFeishuCallbackUrl } from './hostOAuth';

describe('isFeishuCallbackUrl', () => {
  it('accepts only an HTTPS Feishu callback route', () => {
    expect(
      isFeishuCallbackUrl('https://testplatform.tlaic.ac.cn/auth/callback?provider=feishu')
    ).toBe(true);
    expect(isFeishuCallbackUrl('https://testplatform.tlaic.ac.cn/auth/callback/feishu')).toBe(true);
    expect(isFeishuCallbackUrl('https://testplatform.tlaic.ac.cn/')).toBe(false);
    expect(
      isFeishuCallbackUrl('http://testplatform.tlaic.ac.cn/auth/callback?provider=feishu')
    ).toBe(false);
  });
});

describe('buildFeishuEventCallbackUrl', () => {
  it('builds the host-scoped inbound event endpoint', () => {
    expect(buildFeishuEventCallbackUrl('testplatform.tlaic.ac.cn')).toBe(
      'https://testplatform.tlaic.ac.cn/api/center/v1/integrations/feishu/events'
    );
    expect(buildFeishuEventCallbackUrl('http://localhost:8080/ignored')).toBe(
      'https://localhost:8080/api/center/v1/integrations/feishu/events'
    );
    expect(buildFeishuEventCallbackUrl('')).toBe('');
  });
});

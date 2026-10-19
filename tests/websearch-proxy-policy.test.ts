import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configSchema } from '@keeco/config';
import { webProxyForUrl } from '@keeco/websearch';

beforeEach(() => {
  for (const key of ['http_proxy', 'https_proxy', 'all_proxy', 'no_proxy']) {
    vi.stubEnv(key, '');
    vi.stubEnv(key.toUpperCase(), '');
  }
});
afterEach(() => vi.unstubAllEnvs());
const http = new URL('http://public.example/');
const https = new URL('https://public.example/');
const proxyUrl = 'http://proxy.example:3128';

describe('portable web proxy routing', () => {
  it('defaults to direct without deployment proxy settings', () => {
    expect(webProxyForUrl(http, {})).toBeUndefined();
    expect(webProxyForUrl(https, {})).toBeUndefined();
  });

  it('uses protocol-specific environment settings, lowercase precedence and ALL_PROXY fallback', () => {
    vi.stubEnv('HTTP_PROXY', 'http://http-proxy.example:3128');
    vi.stubEnv('HTTPS_PROXY', 'http://https-proxy.example:3128');
    vi.stubEnv('ALL_PROXY', 'https://fallback.example:443');
    expect(webProxyForUrl(http, {})).toBe('http://http-proxy.example:3128');
    expect(webProxyForUrl(https, {})).toBe('http://https-proxy.example:3128');
    vi.stubEnv('https_proxy', proxyUrl);
    expect(webProxyForUrl(https, {})).toBe(proxyUrl);
    vi.stubEnv('HTTPS_PROXY', '');
    vi.stubEnv('https_proxy', '');
    expect(webProxyForUrl(https, {})).toBe('https://fallback.example:443');
  });

  it('ignores inherited proxies in direct mode and lets explicit proxies override the environment', () => {
    vi.stubEnv('ALL_PROXY', 'socks5://unsupported.example:1080');
    expect(webProxyForUrl(https, { proxyMode: 'direct' })).toBeUndefined();
    expect(webProxyForUrl(https, { proxyUrl })).toBe(proxyUrl);
    expect(webProxyForUrl(https, { proxyMode: 'proxy', proxyUrl })).toBe(proxyUrl);
  });

  it('only deployment bypass rules apply to explicit proxies; env no_proxy never overrides them', () => {
    vi.stubEnv('NO_PROXY', 'public.example');
    vi.stubEnv('no_proxy', 'lower.example');
    const options = { proxyUrl, noProxy: 'other.example' };
    // The operator-configured proxy is authoritative; ambient environment
    // variables are not a bypass channel over it (YAML config only).
    expect(webProxyForUrl(https, options)).toBe(proxyUrl);
    expect(webProxyForUrl(new URL('https://other.example/'), options)).toBeUndefined();
    expect(webProxyForUrl(new URL('https://external.example/'), options)).toBe(proxyUrl);
  });

  it.each([
    ['example.com', 'https://sub.example.com/', true],
    ['.example.com', 'https://example.com/', true],
    ['*.example.com', 'https://sub.example.com/', true],
    ['EXAMPLE.COM.', 'https://sub.example.com./', true],
    ['example.com', 'https://notexample.com/', false],
    ['example.com', 'https://example.com.attacker.test/', false],
    ['example.com:443', 'https://example.com/', true],
    ['example.com:443', 'http://example.com/', false],
    ['[2001:4860:4860::8888]:443', 'https://[2001:4860:4860::8888]/', true],
    ['*', 'https://anything.example/', true],
    ['one.example two.example,three.example', 'https://two.example/', true]
  ])('uses the DSH bypass matcher: %s against %s', (noProxy, url, bypass) => {
    expect(webProxyForUrl(new URL(url), { proxyUrl, noProxy })).toBe(bypass ? undefined : proxyUrl);
  });

  it.each([
    'socks5://user:secret@proxy.example:1080',
    'http://',
    'http://proxy.example/path',
    'http://proxy.example/?token=secret'
  ])('rejects invalid proxy settings without leaking credentials: %s', (invalid) => {
    vi.stubEnv('ALL_PROXY', invalid);
    expect(() => webProxyForUrl(https, {})).toThrow('proxy_configuration_invalid');
    expect(() => webProxyForUrl(https, { proxyUrl: invalid })).toThrow(
      'proxy_configuration_invalid'
    );
    try {
      webProxyForUrl(https, { proxyUrl: invalid });
    } catch (error) {
      expect(String(error)).not.toContain('secret');
    }
  });

  it('does not turn missing required proxy configuration into direct access', () => {
    expect(() => webProxyForUrl(https, { proxyMode: 'proxy' })).toThrow(
      'proxy_configuration_invalid'
    );
  });
});

describe('deployment configuration', () => {
  const schema = configSchema.shape.websearch;
  it('has machine-independent defaults and accepts legacy explicit proxy configuration', () => {
    expect(schema.parse(undefined)).toEqual({
      defaultProvider: 'duckduckgo',
      proxyMode: 'auto',
      noProxy: '',
      dnsServers: []
    });
    expect(schema.parse({ defaultProvider: 'bing' }).defaultProvider).toBe('bing');
    expect(schema.safeParse({ defaultProvider: 'unknown' }).success).toBe(false);
    expect(schema.parse({ proxyUrl }).proxyMode).toBe('auto');
    expect(schema.parse({ proxyMode: 'proxy', proxyUrl }).proxyUrl).toBe(proxyUrl);
  });
  it('rejects ambiguous modes and invalid proxy origins at startup', () => {
    for (const value of [
      { proxyMode: 'proxy' },
      { proxyMode: 'direct', proxyUrl },
      { proxyUrl: 'socks5://proxy.example:1080' },
      { proxyUrl: 'http://proxy.example/path' },
      { proxyUrl: 'http://proxy.example/#fragment' }
    ])
      expect(schema.safeParse(value).success).toBe(false);
  });
});
